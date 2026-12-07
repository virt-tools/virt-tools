/* Regression checks for the CSS unicode-range builder: every catalog case is
   replayed against the page core, each result is re-derived from the raw input
   with an independent token parser and set comparison, the wildcard forms are
   expanded by hand, the hand-worked lines are pinned, and the page's offline and
   accessible contract is checked. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'unicode-range-builder';
const file = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(file, 'utf8');
const start = html.indexOf('/* unirange-core:start */');
const end = html.indexOf('/* unirange-core:end */');
assert.ok(start > -1 && end > start, 'unicode-range core markers missing');
const core = html.slice(start, html.indexOf('*/', end) + 2);
const sandbox = { module: {}, String, Math, Number, Error, RegExp, Array, Boolean, parseInt };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = UnicodeRange;', sandbox);
const U = sandbox.module.exports;

const design = (input) => U.design(input);
const failure = (input) => {
  try {
    design(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const catalog = JSON.parse(
  fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8')
);
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog entry missing');
assert.equal(entry.listed, true);
assert.equal(entry.category, 'Encoding');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.ok(entry.tags.includes('unicode-range'));
assert.ok(entry.tags.includes('css'));
assert.ok(entry.sources.length >= 2, 'the CSS Fonts and CSS Syntax references are expected');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source needs an https url');
  assert.ok(/^https:\/\/www\.w3\.org\/TR\/css-/.test(source.url), 'sources should be the W3C modules');
}

// --- every catalog case, replayed against the page core --------------------
const seen = new Set();
for (const testCase of entry.testCases) {
  assert.ok(!seen.has(testCase.name), 'duplicate case name ' + testCase.name);
  seen.add(testCase.name);
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
  } else {
    const result = design(testCase.input);
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key],
        testCase.name + ': ' + key);
    }
  }
}
assert.ok(entry.testCases.length >= 25, 'catalog case count dropped');

// --- second route: an independent token parser and a set comparison --------
function independentIntervals(raw) {
  const tokens = String(raw).split(/[\s,]+/).filter(Boolean);
  return tokens.map((token) => {
    const body = token.replace(/^u\+/i, '');
    if (body.includes('?')) {
      const questions = body.length - body.replace(/\?+$/, '').length;
      const digits = body.slice(0, body.length - questions);
      const start = (digits ? parseInt(digits, 16) : 0) * 16 ** questions;
      return [start, start + 16 ** questions - 1];
    }
    const halves = body.split('-');
    const first = parseInt(halves[0], 16);
    if (halves.length === 1) return [first, first];
    return [first, parseInt(halves[1], 16)];
  }).sort((left, right) => left[0] - right[0]);
}

function mergeIndependently(intervals) {
  const merged = [];
  for (const [start, end] of intervals) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 1) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function expectedPoints(input) {
  if (input.mode === 'list') return null;
  return new Set(Array.from(input.value, (character) => character.codePointAt(0)));
}

// Ranges come out of the VM sandbox with that context's Array prototype, so
// copy them into host arrays before a deep comparison.
function hostRanges(ranges) {
  return Array.from(ranges, (range) => [range.start, range.end]);
}

function checkCoverage(input) {
  const result = design(input);
  const points = expectedPoints(input);
  const expected = points
    ? null
    : mergeIndependently(independentIntervals(input.value));
  const ranges = result.ranges;

  // Ranges are ascending, non-touching and self-consistent.
  let total = 0;
  for (let index = 0; index < ranges.length; index += 1) {
    const range = ranges[index];
    assert.ok(range.start <= range.end, input.value + ': range counts down');
    assert.equal(range.count, range.end - range.start + 1, input.value + ': count');
    total += range.count;
    if (index > 0) {
      assert.ok(ranges[index - 1].end + 1 < range.start,
        input.value + ': ranges touch or overlap after the merge');
    }
  }
  assert.equal(total, result.codepoints, input.value + ': codepoint total');
  assert.equal(result.codepoints, ranges.reduce((sum, range) => sum + range.count, 0),
    input.value + ': duplicate coverage');

  if (expected) {
    assert.deepEqual(hostRanges(ranges), expected,
      input.value + ': interval list');
  } else {
    // Every input codepoint is covered, and every range boundary belongs to the
    // input, so no codepoint outside the input can have crept in.
    for (const point of points) {
      assert.ok(ranges.some((range) => point >= range.start && point <= range.end),
        input.value + ': U+' + point.toString(16) + ' is missing');
    }
    for (const range of ranges) {
      assert.ok(points.has(range.start), input.value + ': range starts outside the input');
      assert.ok(points.has(range.end), input.value + ': range ends outside the input');
    }
    assert.equal(result.codepoints, points.size, input.value + ': union size');
  }

  // The canonical value must parse back to exactly the same intervals.
  assert.deepEqual(mergeIndependently(independentIntervals(result.value)),
    hostRanges(ranges),
    input.value + ': canonical value does not round-trip');

  // A wildcard must expand to exactly its range, and nothing else may use one.
  for (const range of ranges) {
    if (range.text.includes('?')) {
      const questions = range.text.length - range.text.replace(/\?+$/, '').length;
      const digits = range.text.slice(2, range.text.length - questions);
      const start = (digits ? parseInt(digits, 16) : 0) * 16 ** questions;
      assert.equal(start, range.start, range.text + ': wildcard start');
      assert.equal(start + 16 ** questions - 1, range.end, range.text + ': wildcard end');
      assert.ok(questions <= 5, range.text + ': more than five question marks');
      assert.ok(digits.length + questions <= 6, range.text + ': more than six digits');
    } else {
      assert.equal(range.text, range.start === range.end
        ? 'U+' + range.start.toString(16).toUpperCase()
        : 'U+' + range.start.toString(16).toUpperCase() + '-' + range.end.toString(16).toUpperCase(),
        input.value + ': explicit range text');
    }
  }
  return result;
}

let checked = 0;
for (const testCase of entry.testCases) {
  if (testCase.expectedError) continue;
  checkCoverage(testCase.input);
  checked += 1;
}
assert.ok(checked >= 18, 'second route covered too few cases');

// --- hand-worked examples, written down before the code was trusted --------
const abc = design({ mode: 'text', value: 'ABCabc' });
assert.equal(abc.value, 'U+41-43, U+61-63');   // A-C is contiguous, a-c is contiguous
assert.equal(abc.codepoints, 6);
assert.equal(abc.rangeCount, 2);
assert.equal(abc.declaration, 'unicode-range: U+41-43, U+61-63;');

const cafe = design({ mode: 'text', value: 'café' });
assert.equal(cafe.value, 'U+61, U+63, U+66, U+E9'); // c, a and f are not adjacent
assert.equal(cafe.codepoints, 4);
assert.equal(cafe.rangeCount, 4);

const block = design({ mode: 'list', value: 'U+400-4FF', wildcards: true });
assert.equal(block.value, 'U+4??');            // 256 aligned codepoints, three characters shorter
assert.equal(block.codepoints, 256);
assert.equal(block.wildcards, 1);

const nibble = design({ mode: 'list', value: 'U+0-F', wildcards: true });
assert.equal(nibble.value, 'U+?');             // one question mark, no leading digit needed
assert.equal(nibble.codepoints, 16);

const top = design({ mode: 'list', value: 'U+10FF00-10FFFF', wildcards: true });
assert.equal(top.value, 'U+10FF??');           // the wildcard may not pass U+10FFFF
assert.equal(top.codepoints, 256);

const plane = design({ mode: 'list', value: 'U+1????', wildcards: true });
assert.equal(plane.value, 'U+1????');
assert.equal(plane.codepoints, 65536);

const merged = design({ mode: 'list', value: 'U+41, U+42, U+43-44', wildcards: true });
assert.equal(merged.value, 'U+41-44');         // four codepoints fill no whole block
assert.equal(merged.rangeCount, 1);
assert.equal(merged.tokens, 3);

const overlap = design({ mode: 'list', value: 'U+400-4FF, U+4A0-4AF' });
assert.equal(overlap.value, 'U+400-4FF');
assert.equal(overlap.codepoints, 256);

const emoji = design({ mode: 'text', value: '\u{1F600}' });
assert.equal(emoji.value, 'U+1F600');
assert.equal(emoji.characters, 1);             // one code point, two UTF-16 units

const newline = design({ mode: 'text', value: 'A\nB' });
assert.equal(newline.value, 'U+A, U+41-42');   // U+A sorts before U+41

// The whole space cannot fold, because 0x110000 is not a power of sixteen.
const universe = design({ mode: 'list', value: 'U+0-10FFFF', wildcards: true });
assert.equal(universe.value, 'U+0-10FFFF');
assert.equal(universe.codepoints, 1114112);

// --- monotonicity: adding a character can only grow the union -------------
const growing = ['a', 'ab', 'abc', 'abcz', 'abcz\u00e9', 'abcz\u00e9\u{1F600}'];
let previous = 0;
for (const text of growing) {
  const result = design({ mode: 'text', value: text });
  assert.ok(result.codepoints >= previous, 'the union shrank when text grew');
  previous = result.codepoints;
}
assert.equal(previous, 6);

// --- validation and input handling ----------------------------------------
const emptyMessage = 'Enter some text or at least one U+ codepoint first.';
assert.equal(failure({ mode: 'text', value: '' }), emptyMessage);
assert.equal(failure({ mode: 'list', value: '' }), emptyMessage);
assert.equal(failure({ mode: 'list', value: '  \n , ' }), emptyMessage);
assert.equal(failure({ mode: 'text', value: null }), emptyMessage);

const tokenMessage = (token) => '"' + token + '" is not a unicode-range token - write one codepoint (U+41), a range (U+41-5A) or a wildcard block (U+4??).';
for (const token of ['41', 'U+', 'U+G1', 'U+1234567', 'U+4?-5', 'U+4?4', 'U+41-', 'u41', 'U+41-5A-6B']) {
  assert.equal(failure({ mode: 'list', value: token }), tokenMessage(token), 'token ' + token);
}
assert.equal(
  failure({ mode: 'list', value: 'U+110000' }),
  'A codepoint must be between U+0 and U+10FFFF (U+110000 is outside).'
);
assert.equal(
  failure({ mode: 'list', value: 'U+??????' }),
  'A codepoint must be between U+0 and U+10FFFF (U+?????? is outside).'
);
assert.equal(
  failure({ mode: 'list', value: 'U+42-41' }),
  'A range must end at or above its start (U+42-41 counts down).'
);
assert.equal(
  failure({ mode: 'text', value: 'x'.repeat(100001) }),
  'Text is longer than 100000 characters; paste a shorter excerpt.'
);
assert.equal(design({ mode: 'text', value: 'x'.repeat(100000) }).codepoints, 1);

const manyTokens = [];
for (let index = 0; index < 5001; index += 1) manyTokens.push('U+' + (index * 2).toString(16));
assert.equal(
  failure({ mode: 'list', value: manyTokens.join(', ') }),
  'That input needs more than 5000 separate ranges; narrow it down.'
);
assert.equal(design({ mode: 'list', value: manyTokens.slice(0, 5000).join(', ') }).rangeCount, 5000);

// Padded and lower-case tokens are still tokens.
assert.equal(design({ mode: 'list', value: '  u+00e9  ' }).value, 'U+E9');
assert.equal(design({ mode: 'list', value: 'U+0041-0043' }).value, 'U+41-43');
assert.equal(design({ mode: 'list', value: 'U+000000' }).value, 'U+0');

// --- page contract --------------------------------------------------------
assert.ok(html.includes('<form id="range-form"'), 'form missing');
assert.ok(html.includes('novalidate'), 'form should validate in script');
assert.ok(/aria-live="polite"/.test(html), 'results need a live region');
assert.ok(/role="alert"/.test(html), 'error needs an alert role');
assert.ok(html.includes('/assets/app.js'), 'shared app script missing');
assert.ok(html.includes('/assets/theme-init.js'), 'theme init missing');
assert.ok(!/https?:\/\//.test(html), 'page must not reference external origins');
assert.ok(!/\son\w+=/i.test(html), 'inline event handlers are blocked by the CSP');
assert.ok(!/\beval\s*\(/.test(html), 'eval is blocked by the CSP');
assert.equal((html.match(/<label[^>]*\sfor="/g) || []).length, 3, 'every field needs a label');
assert.equal((html.match(/aria-describedby="/g) || []).length, 2, 'every field needs a hint');
assert.ok(/<textarea id="source"/.test(html), 'the source field should be a textarea');
assert.ok(/id="value-out"[^>]*tabindex="0"/.test(html), 'the value should be focusable');
assert.ok(/<select id="mode"/.test(html), 'the mode selector is missing');
assert.ok(/id="copy"[^>]*type="button"|type="button" id="copy"/.test(html), 'copy must not submit the form');

console.log('unicode-range builder: ' + entry.testCases.length
  + ' catalog cases, independent interval re-derivation, wildcard expansion, hand checks, monotonicity and page contract pass');
