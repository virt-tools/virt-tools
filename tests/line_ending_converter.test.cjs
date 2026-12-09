/* Line ending converter: catalog replay, an independent split/join reference over
   every target, properties, refusals, the UTF-8 byte counter and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'line-ending-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* line-ending-core:start */';
const endMarker = '/* line-ending-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');

const sandbox = { module: {}, TextEncoder };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = LineEndingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.convert(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const SEQ = { lf: '\n', crlf: '\r\n', cr: '\r' };

// ---- Exported contract.
assert.deepEqual(plain(C.EOLS), ['lf', 'crlf', 'cr']);
assert.deepEqual(plain(C.FINALS), ['keep', 'ensure', 'strip']);
assert.equal(C.LIMITS.maxChars, 200000);
assert.equal(C.SEQUENCES.crlf, '\r\n');
assert.deepEqual(plain(Object.keys(C)).sort(),
  ['EOLS', 'FINALS', 'LABELS', 'LIMITS', 'MESSAGES', 'SEQUENCES', 'byteLength', 'convert',
    'countBreaks', 'linesOf']);

// ---- An independent reference: count with match(), rebuild by split/join, so it
// shares neither the character scan nor the substitution with the page.
function referenceConvert(text, eol, final, strip) {
  const seq = SEQ[eol];
  const bom = text.charCodeAt(0) === 0xFEFF;
  const body = (bom && strip) ? text.slice(1) : text;
  const breaks = body.match(/\r\n|\r|\n/g) || [];
  const crlf = (body.match(/\r\n/g) || []).length;
  const withoutCrlf = body.split('\r\n').join('');
  const lf = (withoutCrlf.match(/\n/g) || []).length;
  const cr = withoutCrlf.split('\n').join('').split('\r').length - 1;
  let out = body.split(/\r\n|\r|\n/).join(seq);
  if (final === 'ensure') {
    if (out !== '' && !/[\r\n]$/.test(out)) out += seq;
  } else if (final === 'strip') {
    while (out.endsWith(seq)) out = out.slice(0, out.length - seq.length);
  }
  const breaksIn = (value) => (value.match(/\r\n|\r|\n/g) || []).length;
  const linesIn = (value) => {
    const count = breaksIn(value);
    if (count === 0) return value === '' ? 0 : 1;
    return count + (/[\r\n]$/.test(value) ? 0 : 1);
  };
  return {
    output: out, crlf, lf, cr, breaks: breaks.length,
    mixed: [crlf, lf, cr].filter((count) => count > 0).length > 1,
    bom, lines: linesIn(text), outputLines: linesIn(out),
    bytesIn: Buffer.byteLength(text, 'utf8'), bytesOut: Buffer.byteLength(out, 'utf8'),
    changed: out !== text,
  };
}

// ---- The named cases in the catalog, replayed through the same reference.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.testCases.length, 18, '18 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 4);

let rehearsed = 0;
for (const testCase of record.testCases) {
  const { text, eol, final } = testCase.input;
  const stripBom = testCase.input.stripBom === true;
  if (testCase.expected.error) {
    assert.equal(failure({ text, eol, final, stripBom }), testCase.expected.error,
      'refusal: ' + testCase.name);
    continue;
  }
  const result = run({ text, eol, final, stripBom });
  const expected = referenceConvert(text, eol, final, stripBom);
  for (const key of ['output', 'crlf', 'lf', 'cr', 'breaks', 'mixed', 'bom', 'lines',
    'outputLines', 'bytesIn', 'bytesOut', 'changed']) {
    assert.equal(result[key], expected[key], testCase.name + ' ' + key);
    if (testCase.expected[key] !== undefined) {
      assert.equal(result[key], testCase.expected[key], 'catalog expectation ' + testCase.name + ' ' + key);
    }
  }
  rehearsed += 1;
}
assert.equal(rehearsed, 14, 'fourteen catalog cases are replayed');

// ---- Named behaviours worth stating in prose.
const csv = run({ text: 'name,qty\r\nwidget,2\r\n', eol: 'lf', final: 'keep' });
assert.equal(csv.output, 'name,qty\nwidget,2\n');
assert.equal(csv.mixed, false);
assert.equal(csv.changed, true);
const mac = run({ text: 'a\rb\rc\r', eol: 'lf', final: 'keep' });
assert.equal(mac.output, 'a\nb\nc\n');
assert.equal(mac.cr, 3);
assert.equal(mac.lf, 0, 'a CR is not also counted as an LF');
assert.equal(mac.lines, 3);
const mixed = run({ text: 'a\r\nb\nc\rd', eol: 'lf', final: 'keep' });
assert.deepEqual([mixed.crlf, mixed.lf, mixed.cr, mixed.breaks], [1, 1, 1, 3]);
assert.equal(mixed.mixed, true);
assert.equal(mixed.lines, 4);
const stable = run({ text: 'a\nb\n', eol: 'lf', final: 'keep' });
assert.equal(stable.changed, false);
assert.equal(stable.delta, 0);

// ---- Final-break policy.
assert.equal(run({ text: 'a\nb', eol: 'lf', final: 'ensure' }).output, 'a\nb\n');
assert.equal(run({ text: 'a\nb\n', eol: 'lf', final: 'ensure' }).output, 'a\nb\n', 'ensure never doubles');
assert.equal(run({ text: 'a\nb\r\n', eol: 'lf', final: 'ensure' }).output, 'a\nb\n', 'ensure does not add after a break');
assert.equal(run({ text: 'a\nb\n\n', eol: 'lf', final: 'strip' }).output, 'a\nb');
assert.equal(run({ text: 'a\r\n\r\n\r\n', eol: 'crlf', final: 'strip' }).output, 'a');
assert.equal(run({ text: '\r\n', eol: 'lf', final: 'strip' }).output, '');
assert.equal(run({ text: '\r\n', eol: 'lf', final: 'strip' }).outputLines, 0);
assert.equal(run({ text: '\r\n', eol: 'lf', final: 'keep' }).outputLines, 1);
assert.equal(run({ text: 'abc', eol: 'crlf', final: 'ensure' }).output, 'abc\r\n');

// ---- Byte order mark handling.
const stripped = run({ text: '\ufeffa\r\nb', eol: 'lf', final: 'keep', stripBom: true });
assert.equal(stripped.output, 'a\nb');
assert.equal(stripped.bom, true);
assert.equal(stripped.changed, true);
const kept = run({ text: '\ufeffa\nb', eol: 'lf', final: 'keep', stripBom: false });
assert.equal(kept.output, '\ufeffa\nb');
assert.equal(kept.bom, true);
assert.equal(kept.changed, false);
assert.equal(kept.bytesIn, Buffer.byteLength('\ufeffa\nb', 'utf8'));
const middle = run({ text: 'a\ufeffb', eol: 'crlf', final: 'keep', stripBom: true });
assert.equal(middle.bom, false, 'a mark in the middle is not a signature');
assert.equal(middle.output, 'a\ufeffb');

// ---- UTF-8 byte counts, and the fallback used when TextEncoder is absent.
assert.equal(C.byteLength('h\u00e9llo'), 6);
assert.equal(C.byteLength('\u4e2d'), 3);
assert.equal(C.byteLength('\ud83d\ude00'), 4);
assert.equal(C.byteLength('a\r\nb'), 4);
const bare = { module: {} };
vm.createContext(bare);
vm.runInContext(core + '\nmodule.exports = LineEndingCore;', bare);
const B = bare.module.exports;
for (const probe of ['', 'abc', 'h\u00e9llo', '\u4e2d\u6587', '\ud83d\ude00', 'a\r\nb\u00e9']) {
  assert.equal(B.byteLength(probe), Buffer.byteLength(probe, 'utf8'), 'fallback bytes: ' + JSON.stringify(probe));
}
const emoji = run({ text: '\ud83d\ude00\r\n\u00e9', eol: 'lf', final: 'keep' });
assert.equal(emoji.bytesIn, 8);
assert.equal(emoji.bytesOut, 7);
assert.equal(emoji.delta, -1);

// ---- Refusals stay specific.
assert.equal(failure({ text: '' }), 'Paste or type the text whose line endings you want to inspect.');
assert.equal(failure({ text: 'a'.repeat(200001) }),
  'That is more than 200,000 characters; convert a smaller piece of text.');
assert.equal(failure({ text: 'a\nb', eol: 'unix' }),
  'Choose the line ending to write: LF, CRLF or CR.');
assert.equal(failure({ text: 'a\nb', final: 'add' }),
  'Choose what happens to the final line break.');

// ---- The cap is inclusive, and defaults are LF with the ending kept.
const atCap = run({ text: 'a'.repeat(199999) + '\n' });
assert.equal(atCap.bytesOut, 200000);
assert.equal(run({ text: 'a\r\nb' }).output, 'a\nb', 'default target is LF');
assert.equal(run({ text: 'a\nb' }).output, 'a\nb', 'default keeps the final break policy');

// ---- Randomised agreement with the reference over every target and policy.
let seed = 20261202;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const pieces = ['a', 'b', ' ', '0', '\t', '\u00e9', '\u4e2d', '\ud83d\ude00', '\r\n', '\n', '\r',
  '\r\n\r\n', '\n\n', 'x,y', '"quoted"'];
const targets = ['lf', 'crlf', 'cr'];
const policies = ['keep', 'ensure', 'strip'];
for (let trial = 0; trial < 300; trial += 1) {
  const count = Math.floor(random() * 14);
  let text = '';
  for (let index = 0; index < count; index += 1) text += pieces[Math.floor(random() * pieces.length)];
  if (text === '') continue;
  for (const eol of targets) {
    for (const final of policies) {
      for (const stripBom of [false, true]) {
        const input = { text, eol, final, stripBom };
        const result = run(input);
        const expected = referenceConvert(text, eol, final, stripBom);
        for (const key of ['output', 'crlf', 'lf', 'cr', 'breaks', 'mixed', 'bom', 'lines',
          'outputLines', 'bytesIn', 'bytesOut', 'changed']) {
          assert.equal(result[key], expected[key], 'trial ' + trial + ' ' + eol + '/' + final + ' ' + key);
        }
        // The output carries only the chosen sequence.
        const seq = SEQ[eol];
        assert.equal(result.output.split(seq).join('').includes('\r'), false, 'no stray CR, trial ' + trial);
        assert.equal(result.output.split(seq).join('').includes('\n'), false, 'no stray LF, trial ' + trial);
        assert.equal(result.outputFinalBreak, result.output !== '' && /[\r\n]$/.test(result.output));
        // Re-running the same settings is a fixed point.
        if (result.output === '') {
          assert.equal(failure({ text: '', eol, final, stripBom: false }), C.MESSAGES.empty,
            'an emptied text is refused, trial ' + trial);
        } else {
          const again = run({ text: result.output, eol, final, stripBom: false });
          assert.equal(again.output, result.output, 'idempotent, trial ' + trial + ' ' + eol + '/' + final);
        }
      }
    }
  }
}

// ---- Converting to LF and back to CRLF and again to LF loses nothing.
for (let trial = 0; trial < 80; trial += 1) {
  let text = '';
  const count = 1 + Math.floor(random() * 20);
  for (let index = 0; index < count; index += 1) text += pieces[Math.floor(random() * pieces.length)];
  if (text === '') continue;
  const unix = run({ text, eol: 'lf', final: 'keep' }).output;
  const windows = run({ text: unix, eol: 'crlf', final: 'keep' }).output;
  const back = run({ text: windows, eol: 'lf', final: 'keep' }).output;
  assert.equal(back, unix, 'round trip through CRLF, trial ' + trial);
  assert.equal(windows.split('\r\n').join('\u0000'),
    unix.split('\n').join('\u0000'), 'the same lines survive either way, trial ' + trial);
}

// ---- Catalog metadata and the category this tool joins.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Line Ending Converter');
assert.equal(record.category, 'Encoding');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 0, 'bespoke string handling, so nothing is cited');
for (const tag of ['encoding', 'conversion', 'text', 'line-endings', 'crlf', 'newline']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- A slug, name or alias may live in one place only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
const aliases = record.aliases.map((value) => value.toLowerCase());
assert.equal(new Set(aliases).size, aliases.length, 'aliases are internally unique');

assert.equal(catalog.tools.length, 2840, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2579, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Encoding').length, 70, 'Encoding count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 10, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="text">/.test(html), 'the input textarea has a label');
assert.ok(/<label for="eol">/.test(html), 'the target line ending has a label');
assert.ok(/<label for="final">/.test(html), 'the final-break option has a label');
assert.ok(/<label for="strip-bom">/.test(html), 'the byte order mark checkbox has a label');
assert.ok(/<button type="submit" id="run">/.test(html), 'one submit button');
assert.ok(/<button type="button" id="copy"/.test(html), 'copy is a plain button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.equal((html.match(/<form/g) || []).length, 1, 'one form');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.equal((html.match(/<textarea/g) || []).length, 2, 'one input and one result');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), 'the page never assigns raw HTML');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('line ending converter: ' + rehearsed + ' catalog cases, 300 randomised texts x 18 settings, '
  + 'catalog and page contract assertions');
