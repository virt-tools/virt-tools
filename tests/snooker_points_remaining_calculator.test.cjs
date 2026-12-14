/* Snooker points remaining: the 8r + 27 table ceiling modelled independently as a
   simulated clearance, a sweep over every red count and a spread of scorelines, the
   frame arithmetic, the refusals, the catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'snooker-points-remaining-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* spr-core:start */';
const endMarker = '/* spr-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SnookerPointsCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const solve = (input) => plain(C.describe(input));
const failure = (input) => {
  try { C.describe(input); } catch (error) { return error.message; }
  return null;
};
const base = { reds: '6', score1: '38', score2: '22', bestOf: '7', frames1: '2', frames2: '1' };

// ---- An independent model: pot every remaining ball the expensive way and add the
// points up, rather than multiplying. The colours stay in the published order.
const COLOUR_VALUES = [2, 3, 4, 5, 6, 7];
const clearance = (reds) => {
  let total = 0;
  for (let index = 0; index < reds; index += 1) {
    total += 1;                     // the red
    total += Math.max(...COLOUR_VALUES); // the colour behind it, re-spotted
  }
  for (const value of COLOUR_VALUES) total += value;
  return total;
};
const foulsToLead = (net, remaining) => {
  let fouls = 0;
  let deficit = net - remaining;
  while (deficit > 0) { fouls += 1; deficit -= 4; }
  return fouls;
};
const oracle = (input) => {
  const reds = Number(input.reds);
  const score1 = Number(input.score1);
  const score2 = Number(input.score2);
  const bestOf = Number(input.bestOf);
  const frames1 = Number(input.frames1);
  const frames2 = Number(input.frames2);
  const remaining = clearance(reds);
  const level = score1 === score2;
  const margin = Math.abs(score1 - score2);
  const canWin = margin < remaining;
  const net = level ? 1 : margin + 1;
  const target = (bestOf + 1) / 2;
  return {
    reds,
    redValue: reds * (1 + Math.max(...COLOUR_VALUES)),
    pointsRemaining: remaining,
    margin,
    level,
    leader: level ? null : (score1 > score2 ? 'Player 1' : 'Player 2'),
    trailing: level ? null : (score1 > score2 ? 'Player 2' : 'Player 1'),
    canWin,
    canTie: margin <= remaining,
    netNeeded: net,
    foulsNeeded: (canWin || margin <= remaining) ? 0 : foulsToLead(net, remaining),
    framesToWin: target,
    framesRemaining: bestOf - (frames1 + frames2),
    needed1: target - frames1,
    needed2: target - frames2,
    matchWinner: target - frames1 <= 0 ? 'Player 1' : (target - frames2 <= 0 ? 'Player 2' : null)
  };
};
const compare = (actual, expected, label) => {
  for (const [field, value] of Object.entries(expected)) {
    assert.deepEqual(actual[field], value, label + ' ' + field);
  }
};

// ---- Every red count against a spread of scorelines, including the exact boundary
// where the deficit equals the points remaining and one point either side of it.
let checked = 0;
for (let reds = 0; reds <= 15; reds += 1) {
  const remaining = clearance(reds);
  const margins = new Set([0, 1, 2, 4, 8, 16, 27, 60, 100, Math.max(0, remaining - 1),
    remaining, remaining + 1, remaining + 4, remaining + 5, 300]);
  for (const margin of margins) {
    for (const [a, b] of [[margin, 0], [0, margin], [margin + 40, 40]]) {
      const input = { ...base, reds: String(reds), score1: String(a), score2: String(b) };
      compare(solve(input), oracle(input), `reds ${reds} margin ${margin}`);
      checked += 1;
    }
  }
}
assert.ok(checked >= 400, 'the sweep covers every red count');

// ---- The published ceiling: 147 with the full rack, 27 with only the colours.
assert.equal(solve({ ...base, reds: '15', score1: '0', score2: '0' }).pointsRemaining, 147);
assert.equal(solve({ ...base, reds: '0' }).pointsRemaining, 27);
assert.equal(solve({ ...base, reds: '10' }).pointsRemaining, 107);
assert.equal(solve({ ...base, reds: '1' }).pointsRemaining, 35);

// ---- Points remaining only grows with the reds, and fouls only fall as the table
// empties, so a monotonicity slip cannot hide behind one happy case.
let previous = 0;
for (let reds = 0; reds <= 15; reds += 1) {
  const remaining = solve({ ...base, reds: String(reds) }).pointsRemaining;
  assert.ok(remaining > previous, 'reds add points');
  previous = remaining;
}
const fouls = [];
for (let reds = 0; reds <= 15; reds += 1) {
  fouls.push(solve({ ...base, reds: String(reds), score1: '120', score2: '0' }).foulsNeeded);
}
assert.deepEqual(fouls.slice().sort((x, y) => y - x), fouls, 'more reds never need more fouls');

// ---- A tie is a tie, not a win: equal scores need one point, and a deficit equal to
// the points remaining is the respotted-black case.
const level = solve({ ...base, reds: '5', score1: '40', score2: '40' });
assert.equal(level.level, true);
assert.equal(level.leader, null);
assert.equal(level.netNeeded, 1);
const tie = solve({ ...base, reds: '5', score1: '70', score2: '3' });
assert.equal(tie.pointsRemaining, 67);
assert.equal(tie.margin, 67);
assert.equal(tie.canWin, false);
assert.equal(tie.canTie, true);
assert.equal(tie.foulsNeeded, 0);
const past = solve({ ...base, reds: '5', score1: '70', score2: '2' });
assert.equal(past.canWin, false);
assert.equal(past.canTie, false);
assert.equal(past.foulsNeeded, 1);

// ---- Frames: a best-of-7 needs four, a decided match names the winner, and a
// single-frame match leaves both players on one.
assert.equal(solve(base).framesToWin, 4);
assert.equal(solve(base).framesRemaining, 4);
assert.equal(solve({ ...base, frames1: '4', frames2: '2' }).matchWinner, 'Player 1');
assert.equal(solve({ ...base, frames1: '2', frames2: '4' }).matchWinner, 'Player 2');
const single = solve({ ...base, bestOf: '1', frames1: '0', frames2: '0' });
assert.equal(single.framesToWin, 1);
assert.equal(single.framesRemaining, 1);
assert.equal(single.needed1, 1);
assert.equal(single.needed2, 1);

// ---- The boundary values are accepted, one past them refused.
assert.equal(solve({ ...base, reds: '0' }).reds, 0);
assert.equal(solve({ ...base, reds: '15' }).reds, 15);
assert.equal(solve({ ...base, score1: '9999' }).score1, 9999);
assert.equal(solve({ ...base, bestOf: '35', frames1: '17', frames2: '17' }).bestOf, 35);
assert.equal(failure({ ...base, reds: '' }), C.MESSAGES.badReds);
assert.equal(failure({ ...base, reds: 'six' }), C.MESSAGES.badReds);
assert.equal(failure({ ...base, reds: '6.5' }), C.MESSAGES.badReds);
assert.equal(failure({ ...base, reds: '16' }), C.MESSAGES.redsRange);
assert.equal(failure({ ...base, score1: '' }), C.MESSAGES.badScore1);
assert.equal(failure({ ...base, score1: '10000' }), C.MESSAGES.score1Range);
assert.equal(failure({ ...base, score2: '22 points' }), C.MESSAGES.badScore2);
assert.equal(failure({ ...base, score2: '22.5' }), C.MESSAGES.badScore2);
assert.equal(failure({ ...base, bestOf: '' }), C.MESSAGES.badBest);
assert.equal(failure({ ...base, bestOf: '8' }), C.MESSAGES.bestRange);
assert.equal(failure({ ...base, bestOf: '37' }), C.MESSAGES.bestRange);
assert.equal(failure({ ...base, frames1: '' }), C.MESSAGES.badFrames1);
assert.equal(failure({ ...base, frames2: '1.5' }), C.MESSAGES.badFrames2);
assert.equal(failure({ ...base, frames1: '8', frames2: '0' }), C.MESSAGES.framesRange);
assert.equal(failure({ ...base, frames1: '4', frames2: '4' }), C.MESSAGES.framesSum);

// ---- A number is accepted as a number, so a Node sweep can pass it directly.
assert.equal(solve({ ...base, reds: 6, score1: 38, score2: 22 }).pointsRemaining, 75);
assert.equal(solve({ ...base, reds: '6.0' }).pointsRemaining, 75);

// ---- The catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Snooker Points Remaining Calculator');
assert.equal(entry.category, 'Sports & Outdoors');
assert.equal(entry.subcategory, 'Scoring & match play');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(entry.sources.length, 2, 'the rules carry two citations');
for (const source of entry.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'a source is an https URL');
  assert.ok(source.title.length > 40, 'a source title says what it supports');
}
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.method.length > 700, 'method must document the model and its limits');
assert.ok(/8r \+ 27/.test(entry.method), 'the method states the table ceiling');
assert.ok(/respotted black/.test(entry.method), 'the method explains the tie');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 12);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 16);

for (const testCase of entry.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  compare(solve(testCase.input), testCase.expected, testCase.name);
  compare(solve(testCase.input), oracle(testCase.input), testCase.name + ' vs the clearance model');
}

// ---- Catalog totals and the Sports & Outdoors count.
assert.equal(catalog.tools.length, 2968, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2706, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 76,
  'Sports & Outdoors count');

// ---- The new name and aliases belong to no other tool.
const others = new Set();
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const value of [tool.name, ...(tool.aliases || [])]) others.add(value.toLowerCase());
}
for (const value of [entry.name, ...entry.aliases]) {
  assert.ok(!others.has(value.toLowerCase()), 'name or alias already used: ' + value);
}

// ---- The page contract.
assert.match(html, /<html lang="en">/, 'language');
assert.match(html, /name="viewport"/, 'viewport');
assert.match(html, /\/assets\/style\.css/, 'shared stylesheet');
assert.match(html, /<main>/, 'main landmark');
assert.match(html, /<h1>Snooker Points Remaining<\/h1>/, 'page heading');
assert.match(html, /id="err" role="alert" aria-live="polite"/, 'live error region');
assert.match(html, /id="out" hidden aria-live="polite"/, 'live result region');
assert.ok(!/https?:\/\//.test(html), 'no third-party reference on the page');
assert.ok(!/eval\(|new Function/.test(html), 'no eval');
assert.match(html, /@media \(max-width:560px\)/, 'the layout stacks on a phone');
assert.match(html, /min-height:44px/, 'touch targets');
for (const id of ['in-reds', 'in-score1', 'in-score2', 'in-best', 'in-frames1', 'in-frames2',
  'run', 'reset', 'headline', 'sub', 'fact-reds', 'fact-redvalue', 'fact-colours',
  'fact-margin', 'fact-route', 'fact-frames', 'fact-frames-needed']) {
  assert.match(html, new RegExp('id="' + id + '"'), 'missing control ' + id);
}
assert.match(html, /<button type="submit" id="run">Calculate<\/button>/, 'submit button');
assert.match(html, /<button type="button" id="reset" class="ghost">Reset<\/button>/, 'reset button');
assert.match(html, /<label for="in-reds">Reds left on the table<\/label>/, 'labelled reds');

console.log('snooker points remaining: ok');
