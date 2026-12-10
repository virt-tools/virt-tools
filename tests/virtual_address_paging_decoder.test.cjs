/* x86-64 virtual address paging decoder: the bit slicing under both paging
   modes, the canonical-address rule, the exact rejection messages, the page
   contract and every catalog case. The oracle below is written from the
   documented shifts, independently of the page's own arithmetic. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'virtual-address-paging-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* vaddr-core:start */';
const endMarker = '/* vaddr-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreText), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, BigInt, RegExp, module: {} };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = VirtualAddressPagingCore;', sandbox);
const C = sandbox.module.exports;

const failure = (input, mode) => {
  try { C.decode(input, mode == null ? 4 : mode); } catch (error) { return error.message; }
  return null;
};
// The core lives in its own VM realm; compare fields rather than objects.
const indices = (result) => result.entries.map((entry) => entry.index).join(',');

// ---- The documented shift for each level, written out as literals.
const LAYOUT = {
  4: { sign: 47, shifts: [39, 30, 21, 12], names: 'PML4,PDPT,PD,PT' },
  5: { sign: 56, shifts: [48, 39, 30, 21, 12], names: 'PML5,PML4,PDPT,PD,PT' }
};
const oracle = (value, mode) => {
  const layout = LAYOUT[mode];
  return {
    sign: Number((value >> BigInt(layout.sign)) & 1n),
    parts: layout.shifts.map((shift) => Number((value >> BigInt(shift)) & 0x1ffn)),
    offset: Number(value & 0xfffn),
    base: value & ~0xfffn,
    pfn: value >> 12n
  };
};

// ---- A generated sweep: 8 seeds times 24 steps, in both modes.
let sweep = 0;
for (const seed of [0x0, 0x1, 0x55d4, 0x7ffd, 0x1234, 0xdead, 0xffff8880, 0xffffffff]) {
  for (let step = 0; step < 24; step += 1) {
    const value = (BigInt(seed) << 32n) + BigInt(step) * 0x1234567n;
    for (const mode of [4, 5]) {
      const text = '0x' + value.toString(16);
      const parsed = BigInt(value);
      const top = mode === 4 ? parsed >> 47n : parsed >> 56n;
      const want = oracle(parsed, mode);
      const limit = mode === 4 ? 0x1ffffn : 0xffn;
      if (top !== 0n && top !== limit) {
        // Non-canonical in this mode: the page must refuse it, never decode it.
        assert.ok(failure(text, mode).includes('is not a canonical'), 'refuses ' + text + ' in ' + mode + '-level mode');
        continue;
      }
      const result = C.decode(text, mode);
      assert.equal(indices(result), want.parts.join(','), 'indices for ' + text + ' in ' + mode + '-level mode');
      assert.equal(result.entries.map((entry) => entry.name).join(','), LAYOUT[mode].names);
      assert.equal(result.offset, want.offset, 'offset for ' + text);
      assert.equal(BigInt(result.pageBase), want.base, 'page base for ' + text);
      assert.equal(BigInt(result.pfn), want.pfn, 'page frame for ' + text);
      assert.equal(result.half, want.sign ? 'upper (kernel)' : 'lower (user)', 'half for ' + text);
      assert.equal(result.canonical, true);
      sweep += 1;
    }
  }
}
assert.ok(sweep >= 300, 'the sweep covers both modes: ' + sweep);

// ---- Hand-checked vectors: the bit fields and the large-page bases.
const stack = C.decode('0x7ffd12345000', 4);
assert.equal(stack.address, '0x00007FFD12345000');
assert.equal(indices(stack), '255,500,145,325');
assert.equal(stack.entries[0].entryOffsetHex, '0x7F8');
assert.equal(stack.entries[0].entryOffset, '2040');
assert.equal(stack.offset, 0);
assert.equal(stack.pageBase, '0x00007FFD12345000');
assert.equal(stack.pfn, '34356667205');
assert.equal(stack.base2m, '0x00007FFD12200000');
assert.equal(stack.offset2m, '0x145000');
assert.equal(stack.base1g, '0x00007FFD00000000');
assert.equal(stack.offset1g, '0x12345000');
assert.equal(stack.half, 'lower (user)');
assert.ok(stack.notes.join(' ').includes('Bit 47 is 0'));

const kernel = C.decode('0xffffffff81000000', 4);
assert.equal(indices(kernel), '511,510,8,0');
assert.equal(kernel.half, 'upper (kernel)');
assert.ok(kernel.notes.join(' ').includes('PS=1'), 'the large-page caveat is stated');

const five = C.decode('0x00ffffffffffffff', 5);
assert.equal(indices(five), '255,511,511,511,511');
assert.equal(five.offset, 4095);
assert.equal(five.pageBase, '0x00FFFFFFFFFFF000');
assert.equal(five.half, 'lower (user)');

// The same value is canonical in 5-level mode and refused in 4-level mode.
assert.equal(failure('0x0000800000000000', 4), '0x0000800000000000 is not a canonical 48-bit address: bits 63 to 47 must all copy bit 47, so a canonical value is below 0x0000800000000000 or at least 0xFFFF800000000000.');
assert.equal(indices(C.decode('0x0000800000000000', 5)), '0,256,0,0,0');

// ---- Input forms and rejections, with their exact messages.
assert.equal(C.decode('7ffd12345000', 4).address, '0x00007FFD12345000', 'the 0x prefix is optional');
assert.equal(C.decode('  0X7FFD12345000  ', 4).address, '0x00007FFD12345000', 'case and surrounding space are ignored');
assert.equal(C.decode('0', 4).address, '0x0000000000000000');
assert.equal(failure(''), 'Enter a virtual address in hexadecimal, such as 0x7ffd12345000.');
assert.equal(failure('   '), 'Enter a virtual address in hexadecimal, such as 0x7ffd12345000.');
assert.equal(failure('-1'), 'Enter the address as an unsigned hexadecimal value; a leading minus sign is not part of an address.');
assert.equal(failure('0x'), 'Enter the hexadecimal digits after the 0x prefix, such as 0x7ffd12345000.');
assert.equal(failure('0x7ffd 1234'), '"0x7ffd 1234" is not a hexadecimal address. Use the digits 0 to 9 and A to F, with an optional 0x prefix.');
assert.equal(failure('g0'), '"g0" is not a hexadecimal address. Use the digits 0 to 9 and A to F, with an optional 0x prefix.');
assert.equal(failure('0x10000000000000000'), 'A 64-bit address has at most 16 hexadecimal digits; 0x10000000000000000 is longer.');
assert.equal(failure('0x0100000000000000', 5), '0x0100000000000000 is not a canonical 57-bit address: bits 63 to 56 must all copy bit 56, so a canonical value is below 0x0100000000000000 or at least 0xFF00000000000000.');
assert.equal(failure('0x0000800000000000', 4).includes('is not a canonical 48-bit address'), true);
assert.equal(failure('0', 3), 'Unknown paging mode 3; choose 4-level (48-bit) or 5-level (57-bit).');

// ---- Page markup: the documented contract.
for (const id of ['addr-form', 'addr', 'mode', 'err', 'out', 'status', 'reset', 'bits', 'formula', 'walk-note']) {
  assert.ok(html.includes(`id="${id}"`), 'missing element #' + id);
}
assert.ok(/<label class="f" for="addr">/.test(html), 'the input has a label');
assert.ok(/<label class="f" for="mode">/.test(html), 'the mode has a label');
assert.ok(/<option value="4" selected>/.test(html), '4-level paging is the default');
assert.ok(/<option value="5">/.test(html), '5-level paging is available');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status" aria-live="polite"/.test(html), 'the status line is announced');
assert.ok(/<button type="submit" class="primary">/.test(html), 'the decode button submits');
assert.ok(/<button type="button" id="reset"/.test(html), 'reset is a plain button');
assert.equal((html.match(/class="chip"/g) || []).length, 8, 'chip count');
assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
  'the page makes no network or storage calls');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
assert.ok(html.includes('value="0x7ffd12345000"'), 'the example is filled in');
assert.ok(html.includes('@media (max-width:560px)'), 'the layout reflows for phones');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');

// ---- Catalog record and every case in it must agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'x86-64 Virtual Address Paging Decoder');
assert.equal(record.category, 'System');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
assert.ok(record.tags.includes('page-table'));
assert.ok(record.tags.includes('pml4'));
assert.ok(record.aliases.includes('Page Table Index Decoder'));
assert.ok(record.method.length > 1000, 'the method documents the walk and its limits');
for (const phrase of ['bits 47 to 39', 'bits 63 to 47', 'PS=1', 'storage or network']) {
  assert.ok(record.method.includes(phrase), 'method states ' + phrase);
}
assert.equal(record.sources.length, 3, 'sources are cited');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
assert.ok(record.sources.some((source) => source.title.includes('Intel')));
assert.ok(record.sources.some((source) => source.title.includes('x86_64/mm.html')));
assert.equal(catalog.tools.length, 2874, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2613, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 72, 'System count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('pml4')).length, 1, 'one pml4 tag');

assert.equal(record.testCases.length, 32, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 14);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 10);
for (const testCase of record.testCases) {
  const input = testCase.input.address;
  const mode = testCase.input.mode;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input, mode), testCase.expected.error, testCase.name);
    continue;
  }
  const result = C.decode(input, mode);
  const expected = testCase.expected;
  assert.equal(result.half, expected.half, testCase.name + ' half');
  assert.equal(result.offset, expected.offset, testCase.name + ' offset');
  assert.equal(result.pageBase, expected.pageBase, testCase.name + ' page base');
  assert.equal(result.pfn, String(expected.pfn), testCase.name + ' page frame');
  assert.equal(result.base2m, expected.base2m, testCase.name + ' 2 MiB base');
  assert.equal(result.offset2m, expected.offset2m, testCase.name + ' 2 MiB offset');
  assert.equal(result.base1g, expected.base1g, testCase.name + ' 1 GiB base');
  assert.equal(result.offset1g, expected.offset1g, testCase.name + ' 1 GiB offset');
  assert.equal(result.entries.length, expected.entries.length, testCase.name + ' level count');
  for (let i = 0; i < expected.entries.length; i += 1) {
    assert.equal(result.entries[i].name, expected.entries[i].name, testCase.name + ' name ' + i);
    assert.equal(result.entries[i].index, expected.entries[i].index, testCase.name + ' index ' + i);
    assert.equal(result.entries[i].entryOffsetHex, expected.entries[i].entryOffsetHex, testCase.name + ' entry offset ' + i);
  }
}

console.log(slug + ': ' + record.testCases.length + ' catalog cases, ' + sweep + ' swept addresses, the canonical rule and the page contract pass');
