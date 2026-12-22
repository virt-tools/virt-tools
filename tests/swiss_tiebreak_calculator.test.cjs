/* Regression checks for the Swiss tie-break calculator core: the FIDE
   play-off and tie-break rules against an independent crosstable model over
   generated tournaments, catalog case replay, the size and validation limits,
   and the page's offline contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'swiss-tiebreak-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* swt-core:start */');
const end = html.indexOf('/* swt-core:end */');
assert.ok(start > -1 && end > start, 'swt core markers missing');
const core = html.slice(start, end + '/* swt-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SwissTiebreakCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const build = (games, tiebreak) => plain(C.compute({ games, tiebreak }));
const failure = (games, tiebreak) => {
  try {
    plain(C.compute({ games, tiebreak }));
  } catch (error) {
    return error.message;
  }
  return null;
};

const DEFAULT_GAMES = [
  '1 Alice Bob 1-0',
  '1 Carol Dave 1/2-1/2',
  '2 Alice Dave 1-0',
  '2 Bob Carol 1-0',
  '3 Alice Bob 1/2-1/2',
  '3 Carol Dave 1/2-1/2',
].join('\n');

// ---- Library surface.
assert.equal(C.MAX_PLAYERS, 64);
assert.equal(C.MIN_ROUNDS, 3);
assert.equal(C.MAX_ROUNDS, 15);
assert.equal(C.TIEBREAKS.length, 6);
assert.equal(typeof C.compute, 'function');
assert.equal(typeof C.parseGames, 'function');
assert.equal(typeof C.formatScore, 'function');
assert.deepEqual(C.formatScore && [0, 0.5, 1.5, 2.25, 4].map(C.formatScore), ['0', '0.5', '1.5', '2.25', '4']);

// ---- The shipped default example ranks as documented.
const shipped = html.slice(html.indexOf('<textarea id="games"'), html.indexOf('</textarea>'));
const defaultGames = shipped.slice(shipped.indexOf('>') + 1);
assert.equal(defaultGames, DEFAULT_GAMES, 'page default matches the documented example');
const parsed = C.parseGames(DEFAULT_GAMES);
assert.deepEqual(plain(parsed.players), ['Alice', 'Bob', 'Carol', 'Dave']);
assert.equal(parsed.rounds, 3);
assert.equal(parsed.games.length, 6);

const example = build(DEFAULT_GAMES, 'buchholz');
assert.equal(example.rounds, 3);
assert.equal(example.players, 4);
assert.equal(example.games, 6);
assert.equal(example.tiebreakLabel, 'Buchholz');
assert.deepEqual(example.leaders, ['Alice']);
assert.deepEqual(example.order, ['Alice', 'Bob', 'Dave', 'Carol']);
assert.deepEqual(example.ranks, ['1', '2', '3', '4']);
const alice = example.standings[0];
assert.equal(alice.player, 'Alice');
assert.equal(alice.score, 2.5);
assert.equal(alice.buchholz, 4);
assert.equal(alice.buchholzCut1, 3);
assert.equal(alice.buchholzMedian1, 1.5);
assert.equal(alice.sonnebornBerger, 3.25);
assert.equal(alice.sonnebornBergerCut1, 2.25);
assert.equal(alice.progressive, 5.5);
assert.equal(alice.tiebreakValue, 4);
const dave = example.standings[2];
const carol = example.standings[3];
assert.equal(dave.player, 'Dave');
assert.equal(dave.score, 1);
assert.equal(dave.buchholz, 4.5);
assert.equal(dave.buchholzCut1, 3.5);
assert.equal(dave.sonnebornBerger, 1);
assert.equal(dave.sonnebornBergerCut1, 0.5);
assert.equal(carol.buchholz, 3.5);
assert.equal(carol.buchholzCut1, 2.5);
assert.equal(carol.sonnebornBerger, 1);
assert.equal(carol.progressive, 2);

// Progressive score reorders Carol above Dave because their cumulative scores
// are equal but Buchholz is not the tie-break here; both share third place.
const progressive = build(DEFAULT_GAMES, 'progressive');
assert.deepEqual(progressive.ranks, ['1', '2', '3=', '3=']);
assert.deepEqual(progressive.order, ['Alice', 'Bob', 'Carol', 'Dave']);

// The tie-break field follows the selected key.
const bySb = build(DEFAULT_GAMES, 'sonneborn-berger');
assert.equal(bySb.tiebreakLabel, 'Sonneborn-Berger');
assert.equal(bySb.standings[0].tiebreakValue, 3.25);

// ---- Independent model: build a crosstable, then derive every metric.
const RESULTS = {
  '1-0': [1, 0],
  '0-1': [0, 1],
  '1/2-1/2': [0.5, 0.5],
  '0.5-0.5': [0.5, 0.5],
};
const FIELDS = {
  'buchholz': 'buchholz',
  'buchholz-c1': 'buchholzCut1',
  'buchholz-m1': 'buchholzMedian1',
  'sonneborn-berger': 'sonnebornBerger',
  'sb-c1': 'sonnebornBergerCut1',
  'progressive': 'progressive',
};
const independent = (games) => {
  const lines = games.split('\n').map((line) => line.trim()).filter(Boolean);
  const names = [];
  const table = new Map();
  const rounds = Math.max(...lines.map((line) => Number(line.split(/\s+/)[0])));
  for (const line of lines) {
    const [rnd, white, black, result] = line.split(/\s+/);
    const [wp, bp] = RESULTS[result];
    for (const name of [white, black]) {
      if (!table.has(name)) {
        table.set(name, { points: 0, byRound: new Map(), meetings: [] });
        names.push(name);
      }
    }
    const w = table.get(white);
    const b = table.get(black);
    w.points += wp;
    b.points += bp;
    w.byRound.set(Number(rnd), wp);
    b.byRound.set(Number(rnd), bp);
    w.meetings.push({ opponent: black, points: wp });
    b.meetings.push({ opponent: white, points: bp });
  }
  const out = new Map();
  for (const name of names) {
    const me = table.get(name);
    const opponentScores = me.meetings.map((meeting) => table.get(meeting.opponent).points);
    const sorted = opponentScores.slice().sort((a, b) => a - b);
    const buchholz = opponentScores.reduce((sum, value) => sum + value, 0);
    const buchholzCut1 = sorted.slice(1).reduce((sum, value) => sum + value, 0);
    const buchholzMedian1 = sorted.slice(1, -1).reduce((sum, value) => sum + value, 0);
    let sonnebornBerger = 0;
    for (const meeting of me.meetings) sonnebornBerger += meeting.points * table.get(meeting.opponent).points;
    const lowest = sorted[0];
    const contributions = me.meetings
      .filter((meeting) => table.get(meeting.opponent).points === lowest)
      .map((meeting) => meeting.points * table.get(meeting.opponent).points);
    const sonnebornBergerCut1 = sonnebornBerger - Math.min(...contributions);
    let progressive = 0;
    let running = 0;
    for (let round = 1; round <= rounds; round += 1) {
      running += me.byRound.get(round) || 0;
      progressive += running;
    }
    const round2 = (value) => Math.round(value * 100) / 100;
    out.set(name, {
      score: round2(me.points),
      buchholz: round2(buchholz),
      buchholzCut1: round2(buchholzCut1),
      buchholzMedian1: round2(buchholzMedian1),
      sonnebornBerger: round2(sonnebornBerger),
      sonnebornBergerCut1: round2(sonnebornBergerCut1),
      progressive: round2(progressive),
    });
  }
  return { names, table, rounds, rows: out };
};

// ---- Generated tournaments: every metric and the ranking agree with the model.
let seed = 20261221;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (list) => list[Math.floor(random() * list.length)];
let checked = 0;
for (let trial = 0; trial < 80; trial += 1) {
  const playerCount = 2 * (1 + Math.floor(random() * 5));
  const roundCount = 3 + Math.floor(random() * 3);
  const players = Array.from({ length: playerCount }, (_, index) => 'p' + index);
  const lines = [];
  let rotation = 0;
  for (let round = 1; round <= roundCount; round += 1) {
    rotation = (rotation + 1) % playerCount;
    const order = players.slice(rotation).concat(players.slice(0, rotation));
    for (let index = 0; index < order.length; index += 2) {
      lines.push([round, order[index], order[index + 1], pick(['1-0', '0-1', '1/2-1/2'])].join(' '));
    }
  }
  const games = lines.join('\n');
  const model = independent(games);
  // Total points awarded equals the number of games.
  const totalScore = Array.from(model.rows.values()).reduce((sum, row) => sum + row.score, 0);
  assert.equal(totalScore, lines.length, 'total points equal games');
  for (const key of Object.keys(FIELDS)) {
    const result = build(games, key);
    assert.equal(result.rounds, roundCount, 'rounds');
    assert.equal(result.players, playerCount, 'players');
    assert.equal(result.games, lines.length, 'games');
    for (const row of result.standings) {
      const expected = model.rows.get(row.player);
      for (const field of ['score', 'buchholz', 'buchholzCut1', 'buchholzMedian1', 'sonnebornBerger', 'sonnebornBergerCut1', 'progressive']) {
        assert.equal(row[field], expected[field], field + ' of ' + row.player + ' on trial ' + trial);
      }
      assert.equal(row.tiebreakValue, expected[FIELDS[key]], 'tiebreak value ' + key);
      assert.ok(row.buchholz <= roundCount * roundCount, 'Buchholz ceiling');
      assert.ok(row.buchholzMedian1 <= row.buchholzCut1 && row.buchholzCut1 <= row.buchholz, 'modifier chain');
      assert.ok(row.progressive >= 0 && row.progressive <= (roundCount * (roundCount + 1)) / 2, 'progressive bounds');
    }
    // Ranking follows score then the chosen tie-break, ties keep appearance order.
    const expectedOrder = model.names.slice().sort((a, b) => {
      const left = model.rows.get(a);
      const right = model.rows.get(b);
      if (right.score !== left.score) return right.score - left.score;
      const l = left[FIELDS[key]];
      const r = right[FIELDS[key]];
      if (r !== l) return r - l;
      return model.names.indexOf(a) - model.names.indexOf(b);
    });
    assert.deepEqual(result.order, expectedOrder, 'order on ' + key);
    result.standings.forEach((row, index) => {
      const better = result.standings.filter((other) => other.score > row.score
        || (other.score === row.score && other.tiebreakValue > row.tiebreakValue)).length;
      const same = result.standings.filter((other) => other.score === row.score
        && other.tiebreakValue === row.tiebreakValue).length;
      assert.equal(row.rank, better + 1, 'rank of ' + row.player);
      assert.equal(row.tied, same > 1, 'tie flag of ' + row.player);
      assert.equal(row.rankText, String(row.rank) + (row.tied ? '=' : ''), 'rank text of ' + row.player);
      assert.equal(result.order[index], row.player, 'order aligns with standings');
    });
  }
  checked += 1;
}
assert.equal(checked, 80);

// ---- Size limits: 64 players fit, 65 do not; 15 rounds fit, 16 do not.
const roundRobinPairs = (players, rotations) => {
  const lines = [];
  let rotation = 0;
  for (let round = 1; round <= rotations; round += 1) {
    rotation = (rotation + 1) % players.length;
    const order = players.slice(rotation).concat(players.slice(0, rotation));
    for (let index = 0; index < order.length; index += 2) {
      lines.push(round + ' ' + order[index] + ' ' + order[index + 1] + ' ' + (index % 4 === 0 ? '1-0' : '1/2-1/2'));
    }
  }
  return lines.join('\n');
};
const sixtyFour = Array.from({ length: 64 }, (_, index) => 'player' + index);
const big = build(roundRobinPairs(sixtyFour, 3), 'buchholz');
assert.equal(big.players, 64);
assert.equal(big.games, 96);
const sixtySix = Array.from({ length: 66 }, (_, index) => 'player' + index);
assert.equal(failure(roundRobinPairs(sixtySix, 1), 'buchholz'),
  'A tournament is limited to 64 players; this one lists more.');
const fifteen = build(roundRobinPairs(['Alice', 'Bob'], 15), 'buchholz');
assert.equal(fifteen.rounds, 15);
assert.equal(fifteen.games, 15);
assert.equal(failure('16 Alice Bob 1-0', 'buchholz'),
  'Line 1: round must be a whole number from 1 to 15.');
assert.equal(failure('x'.repeat(60001), 'buchholz'),
  'The game list is too long; a tournament is limited to 64 players and 15 rounds.');

// ---- Validation surface.
assert.equal(failure('   \n\n', 'buchholz'),
  'Paste the tournament games, one per line: round white black result.');
assert.equal(failure('1 Alice Bob', 'buchholz'),
  'Line 1: write each game as "round white black result", for example "1 Alice Bob 1-0".');
assert.equal(failure('1 Alice Bob 1-0 1-0', 'buchholz'),
  'Line 1: write each game as "round white black result", for example "1 Alice Bob 1-0".');
assert.equal(failure('one Alice Bob 1-0', 'buchholz'),
  'Line 1: round must be a whole number from 1 to 15.');
assert.equal(failure('1 Alice Bob/Smith 1-0', 'buchholz'),
  'Line 1: "Bob/Smith" is not a valid player name; use 1 to 24 characters of letters, digits, dot, underscore or hyphen.');
assert.equal(failure('1 Alice Bob 1-0\n1 ' + 'a'.repeat(25) + ' Carol 1-0', 'buchholz'),
  'Line 2: "' + 'a'.repeat(25) + '" is not a valid player name; use 1 to 24 characters of letters, digits, dot, underscore or hyphen.');
assert.equal(failure('1 Alice Alice 1-0', 'buchholz'),
  'Line 1: a player cannot be paired with themselves.');
assert.equal(failure('1 Alice Bob 2-0', 'buchholz'),
  'Line 1: result must be 1-0, 0-1, 1/2-1/2 or 0.5-0.5.');
assert.equal(failure('1 Alice Bob 1-0\n1 Alice Carol 1-0', 'buchholz'),
  'Player "Alice" is listed twice in round 1; every player plays one game per round.');
assert.equal(failure('1 Alice Bob 1-0\n1 Carol Dave 1-0\n3 Alice Carol 1-0\n3 Bob Dave 1-0', 'buchholz'),
  'Rounds must be numbered from 1 without gaps; round 2 is missing.');
assert.equal(failure('1 Alice Bob 1-0\n1 Carol Dave 1-0\n2 Alice Carol 1-0\n2 Bob Dave 1-0', 'buchholz'),
  'Enter at least 3 rounds; the cut and median tie-breaks need a third round.');
assert.equal(failure('1 Alice Bob 1-0\n1 Carol Dave 1-0\n2 Alice Dave 1-0\n3 Alice Bob 1-0\n3 Carol Dave 1-0', 'buchholz'),
  'Player "Bob" has no game in round 2; byes, forfeits and unplayed rounds are not modelled.');
assert.equal(failure(DEFAULT_GAMES, 'median'),
  'Choose a tie-break: buchholz, buchholz-c1, buchholz-m1, sonneborn-berger, sb-c1 or progressive.');
assert.equal(build(DEFAULT_GAMES).tiebreak, 'buchholz', 'the tie-break defaults to Buchholz');
// Names accept digits, dots, underscores and hyphens; case is significant.
const named = build('1 p.one A_2 1-0\n1 x-y Z9 1-0\n2 p.one A_2 1-0\n2 x-y Z9 1-0\n3 p.one x-y 1-0\n3 A_2 Z9 1-0', 'buchholz');
assert.deepEqual(named.order, ['p.one', 'x-y', 'A_2', 'Z9']);
// Names are case-sensitive: Alice and alice are two different players.
const mixedCase = build('1 Alice alice 1-0\n1 Bob Carol 1-0\n2 Alice Bob 1-0\n2 alice Carol 1-0\n3 Alice Carol 1-0\n3 alice Bob 1-0', 'buchholz');
assert.equal(mixedCase.players, 4, 'case-sensitive names');
assert.deepEqual(plain(C.parseGames('1 Alice alice 1-0\n2 Alice alice 1-0\n3 Alice alice 1-0').players), ['Alice', 'alice']);

// ---- Catalog cases replay exactly.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.listed, true);
assert.equal(record.category, 'Sports & Outdoors');
assert.equal(record.subcategory, 'Scoring & match play');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 2);
assert.equal(record.sources[0].url, 'https://handbook.fide.com/chapter/TieBreakRegulations032026');
assert.equal(record.sources[1].url, 'https://en.wikipedia.org/wiki/Buchholz_system');
assert.ok(record.method.includes('14.1.1'), 'the method names the SB Cut-1 clause');
const subset = (actual, expected, where) => {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), where + ': array');
    assert.equal(actual.length, expected.length, where + ': length');
    expected.forEach((item, index) => subset(actual[index], item, where + '[' + index + ']'));
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object', where + ': object');
    for (const key of Object.keys(expected)) subset(actual[key], expected[key], where + '.' + key);
    return;
  }
  assert.deepEqual(actual, expected, where);
};
const counts = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  counts[testCase.kind] += 1;
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.games, testCase.input.tiebreak), testCase.expectedError, testCase.name);
    continue;
  }
  subset(build(testCase.input.games, testCase.input.tiebreak), testCase.expected, testCase.name);
}
assert.deepEqual(counts, { golden: 6, boundary: 5, validation: 12 });
assert.equal(record.testCases.length, 23);

// ---- Catalog totals and uniqueness.
assert.equal(catalog.tools.length, 3154, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2892, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Sports & Outdoors').length, 82, 'Sports & Outdoors count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'slug appears once');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'name appears once');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug
  && (tool.aliases || []).some((alias) => alias.toLowerCase() === record.name.toLowerCase())), 'no alias carries the new name');
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug
  && ((tool.aliases || []).some((alias) => record.aliases.map((item) => item.toLowerCase()).includes(alias.toLowerCase()))
    || (tool.tags || []).includes('buchholz'))), 'aliases and the distinctive tag are new');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');

// ---- Page contract: one form, one inline script, live regions, no storage or network.
assert.match(html, /<title>[^<]*Swiss Tournament Tie-Break Calculator[^<]*<\/title>/);
assert.match(html, /<form id="sw-form" novalidate>/);
assert.match(html, /<textarea id="games"[^>]*>/);
assert.match(html, /<select id="tiebreak">/);
assert.match(html, /id="out"[^>]*aria-live="polite"/);
assert.match(html, /id="err" role="alert" aria-live="polite"/);
assert.match(html, /min-height:46px/);
assert.match(html, /<abbr title="Buchholz">BH<\/abbr>/);
assert.equal((html.match(/<script(?![^>]*\bsrc=)/g) || []).length, 1, 'exactly one inline script');
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one heading');
assert.ok(!/\bfetch\s*\(/.test(html), 'page must not fetch');
assert.ok(!/XMLHttpRequest|WebSocket|EventSource/.test(html), 'page must not open a connection');
assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'page must not use storage');
assert.ok(!/eval\s*\(|new Function/.test(html), 'page must not evaluate strings');
assert.ok(!/https?:\/\//.test(html), 'page must not reference remote URLs');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.match(html, /\[hidden\]\{display:none!important\}/);
assert.match(html, /setAttribute\("aria-invalid", "true"\)/, 'the refused field is marked invalid');
assert.match(html, /removeAttribute\("aria-invalid"\)/, 'the mark clears on a good run');

console.log('swiss tie-break calculator: all checks passed');
