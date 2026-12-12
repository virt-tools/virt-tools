/* Regression checks for the MERV explainer core, the ASHRAE 52.2 threshold
   table, the rating groups and the catalog test cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'merv-rating-explainer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* merv-core:start */';
const endMarker = '/* merv-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'MERV core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\s*\(/.test(core), 'the core stays free of DOM and storage');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = MervCore;', sandbox);
const C = sandbox.module.exports;

const describeRating = (merv) => C.describe({ merv });

// ---- The threshold table is the standard's Table 12-1 values: no minimum
// below MERV 11, then 20, 35, 50, 75, 85 and 95 percent in the 0.3-1 um band.
assert.deepEqual(Object.keys(C.FINE_MINIMUM).map(Number).sort((a, b) => a - b), [11, 12, 13, 14, 15, 16]);
assert.equal(C.FINE_MINIMUM[11], 20);
assert.equal(C.FINE_MINIMUM[12], 35);
assert.equal(C.FINE_MINIMUM[13], 50);
assert.equal(C.FINE_MINIMUM[14], 75);
assert.equal(C.FINE_MINIMUM[15], 85);
assert.equal(C.FINE_MINIMUM[16], 95);
for (let merv = 1; merv <= 10; merv += 1) {
  assert.equal(describeRating(merv).fineMinimum, null, `MERV ${merv} has no fine-band minimum`);
}

// ---- Group boundaries: 1-4, 5-8, 9-12, 13-16.
const groupOf = (merv) => C.groupFor(merv).label;
assert.equal(groupOf(1), 'MERV 1–4 · coarse-particle group');
assert.equal(groupOf(4), 'MERV 1–4 · coarse-particle group');
assert.equal(groupOf(5), 'MERV 5–8 · mold-spore group');
assert.equal(groupOf(8), 'MERV 5–8 · mold-spore group');
assert.equal(groupOf(9), 'MERV 9–12 · fine-dust group');
assert.equal(groupOf(12), 'MERV 9–12 · fine-dust group');
assert.equal(groupOf(13), 'MERV 13–16 · sub-micron group');
assert.equal(groupOf(16), 'MERV 13–16 · sub-micron group');

// ---- The pass share is the complement of the minimum, computed here rather
// than reused from the page.
for (const merv of [11, 12, 13, 14, 15, 16]) {
  const result = describeRating(merv);
  assert.equal(result.fineMinimum, C.FINE_MINIMUM[merv]);
  const expectedPass = 100 - C.FINE_MINIMUM[merv];
  assert.ok(result.passText.includes(`Up to ${expectedPass}%`), `MERV ${merv} pass share`);
}

// ---- The EPA guidance switches at MERV 13.
assert.match(describeRating(12).homeText, /^Below the MERV 13/);
assert.match(describeRating(13).homeText, /^Meets the MERV 13/);
assert.match(describeRating(16).homeText, /^Meets the MERV 13/);

// ---- The ladder marks exactly the group the entered rating falls in.
const ladderFor = (merv) => describeRating(merv).ladder;
const currentRanges = (merv) => ladderFor(merv).filter((row) => row.current).map((row) => row.range).join(',');
assert.equal(ladderFor(13).length, 5);
assert.equal(currentRanges(13), '13–15');
assert.equal(currentRanges(2), '1–4');
assert.equal(currentRanges(9), '5–10');
assert.equal(currentRanges(11), '11–12');
assert.equal(currentRanges(16), '16');
assert.equal(ladderFor(13)[4].fine, '≥ 95%');

// ---- Every rating carries a group note and non-empty guidance text.
for (let merv = 1; merv <= 16; merv += 1) {
  const result = describeRating(merv);
  assert.ok(result.groupNote.length > 20, `MERV ${merv} group note`);
  assert.ok(result.contaminants.length > 20, `MERV ${merv} contaminants`);
  assert.ok(result.applications.length > 20, `MERV ${merv} applications`);
  assert.ok(result.construction.length > 20, `MERV ${merv} construction`);
}

// ---- Rejections.
const rejects = (input, pattern, label) =>
  assert.throws(() => C.describe(input), pattern, label);
rejects({ merv: '' }, /Enter a MERV rating\./);
rejects({ merv: '   ' }, /Enter a MERV rating\./);
rejects({}, /Enter a MERV rating\./);
rejects({ merv: 'abc' }, /A MERV rating must be a whole number\./);
rejects({ merv: '13.5' }, /A MERV rating must be a whole number\./);
rejects({ merv: '-2' }, /A MERV rating must be a whole number\./);
rejects({ merv: '13K' }, /A MERV rating must be a whole number\./);
rejects({ merv: '0' }, /A MERV rating must be from 1 to 16\./);
rejects({ merv: '17' }, /A MERV rating must be from 1 to 16\./);
rejects({ merv: '9999' }, /A MERV rating must be from 1 to 16\./);
assert.equal(C.parseMerv(' 16 '), 16, 'surrounding whitespace is accepted');

// ---- The page contract.
assert.match(html, /<h1>MERV Rating Explainer<\/h1>/);
assert.match(html, /id="in-merv"/);
assert.match(html, /<label class="f" for="in-merv">MERV rating<\/label>/);
assert.match(html, /Everything runs locally in your browser/);
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external resources on the page');
assert.ok(!/onclick=|onsubmit=/.test(html), 'no inline event handler attributes');

// ---- Replay every canonical catalog test case against the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog entry present');
assert.equal(record.category, 'Home Systems');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.listed, true);
assert.equal(record.sources.length, 3, 'three published sources');
assert.ok(record.method && record.method.length > 700, 'method explains the rating and its limits');
assert.ok(record.description.endsWith('Runs locally in your browser.'));
assert.equal(record.testCases.length, 18, 'catalog has the full test case set');
assert.equal(catalog.tools.length, 2907, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2645, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home Systems').length, 74, 'Home Systems count');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.throws(
      () => C.describe(testCase.input),
      new RegExp(testCase.expectedError.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
      testCase.name
    );
    continue;
  }
  const result = C.describe(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (key === 'currentLadderRange') {
      const current = result.ladder.filter((row) => row.current);
      assert.equal(current.length, 1, testCase.name);
      assert.equal(current[0].range, value, testCase.name);
    } else if (key === 'ladderRowCount') {
      assert.equal(result.ladder.length, value, testCase.name);
    } else if (key === 'lastLadderRange') {
      assert.equal(result.ladder[result.ladder.length - 1].range, value, testCase.name);
    } else if (key === 'lastLadderFine') {
      assert.equal(result.ladder[result.ladder.length - 1].fine, value, testCase.name);
    } else if (value === null) {
      assert.equal(result[key], null, testCase.name + ' ' + key);
    } else {
      assert.equal(result[key], value, testCase.name + ' ' + key);
    }
  }
}

console.log(slug + ': all checks passed (' + record.testCases.length + ' catalog cases)');
