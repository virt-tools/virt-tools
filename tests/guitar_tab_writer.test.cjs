/* Regression checks for the Guitar Tab Writer: the 26 catalog cases, an
   independent brute-force check of the fingering optimiser, the tab layout,
   the refusal edges and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'guitar-tab-writer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* guitar-tab-core:start */';
const endMarker = '/* guitar-tab-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GuitarTab;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Guitar Tab Writer');
assert.equal(record.category, 'Music');
assert.equal(record.subcategory, 'Notation & Engraving');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
for (const tag of ['music', 'guitar', 'tablature', 'notation', 'fingering']) {
  assert.ok(record.tags.includes(tag), `tag ${tag}`);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.length > 1200, 'method records the arithmetic');
assert.ok(typeof record.guidance === 'string' && record.guidance.length > 60 && record.guidance.length < 500,
  'guidance states the limits and stays a banner');
assert.equal(record.sources.length, 2, 'two sources');
for (const source of record.sources) {
  assert.match(source.url, /^https:\/\//, 'every source has an https URL');
  assert.match(source.title, /Wikipedia/, 'the source names the reference');
}
assert.match(record.sources[0].title, /Tablature/, 'the first source documents tablature');
assert.match(record.sources[1].title, /Standard tuning/, 'the second source documents the tuning');

assert.equal(catalog.tools.length, 2845, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2584, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 70, 'Music count');

// The slug, name and aliases must not be shared with another record.
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const others = [tool.slug, tool.name, ...(tool.aliases || []), ...(tool.tags || [])]
    .map((value) => value.toLowerCase());
  for (const value of [record.slug, record.name, ...record.aliases]) {
    assert.ok(!others.includes(value.toLowerCase()), `"${value}" collides with ${tool.slug}`);
  }
}

const failure = (input) => {
  try {
    C.check(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  if (testCase.kind === 'validation') {
    const message = failure(testCase.input);
    assert.ok(message, `${testCase.name}: expected a refusal`);
    assert.equal(message, testCase.expected.expectedError, `${testCase.name}: refusal text`);
    assert.ok(message.endsWith('.'), `${testCase.name}: the refusal is a full sentence`);
    continue;
  }
  const result = C.check(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.equal(result[key], expected, `${testCase.name}: ${key}`);
  }
}
assert.equal(kinds.golden, 8, 'eight golden cases');
assert.equal(kinds.boundary, 6, 'six boundary cases');
assert.equal(kinds.validation, 12, 'twelve validation cases');
assert.equal(record.testCases.length, 26, 'twenty-six catalog cases');

// ---- Independent brute-force optimum. The candidate lists and the cost are
//      rebuilt here from the tuning tables, and every combination of frets is
//      enumerated instead of using a shortest-path pass.
const OPEN = {
  standard: [64, 59, 55, 50, 45, 40],
  dropd: [64, 59, 55, 50, 45, 38],
  dadgad: [62, 57, 55, 50, 45, 38],
  bass: [43, 38, 33, 28],
  ukulele: [69, 64, 60, 67],
  mandolin: [76, 69, 62, 55],
  custom: [64, 59, 55, 50, 45, 40]
};
const CUSTOM = {
  custom: 'E4 B3 G3 D3 A2 E2'
};
const NAMES = {
  standard: ['E', 'B', 'G', 'D', 'A', 'E'],
  dropd: ['E', 'B', 'G', 'D', 'A', 'D'],
  dadgad: ['D', 'A', 'G', 'D', 'A', 'D'],
  bass: ['G', 'D', 'A', 'E'],
  ukulele: ['A', 'E', 'C', 'G'],
  mandolin: ['E', 'A', 'D', 'G'],
  custom: ['E', 'B', 'G', 'D', 'A', 'E']
};
const PC = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiName(midi) {
  return PC[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}
function candidates(midi, open, capo, position) {
  const found = [];
  for (let string = 0; string < open.length; string += 1) {
    const fret = midi - open[string] - capo;
    if (fret < 0 || fret > 19) continue;
    if (position !== null && fret !== 0 && (fret < position || fret > position + 4)) continue;
    found.push({ string, fret });
  }
  return found;
}
function costOf(path, open) {
  let total = 0;
  for (let i = 0; i < path.length; i += 1) {
    total += 0.2 * path[i].fret - (path[i].fret === 0 ? 0.3 : 0);
    if (i === 0) {
      total += 0.001 * path[i].string;
    } else {
      total += Math.abs(path[i].fret - path[i - 1].fret) +
        0.25 * Math.abs(path[i].string - path[i - 1].string);
    }
  }
  return total;
}
function bruteForce(midiList, open, capo, position) {
  const lists = midiList.map((midi) => candidates(midi, open, capo, position));
  if (lists.some((list) => list.length === 0)) return null;
  let best = Infinity;
  const current = [];
  function walk(index) {
    if (index === lists.length) {
      best = Math.min(best, costOf(current, open));
      return;
    }
    for (const candidate of lists[index]) {
      current.push(candidate);
      walk(index + 1);
      current.pop();
    }
  }
  walk(0);
  return best;
}
function cell(fret) {
  return '-' + String(fret).padStart(2, '-') + '-';
}
function expectedTab(events, names) {
  const blocks = [];
  for (let startIndex = 0; startIndex < events.length; startIndex += 16) {
    const chunk = events.slice(startIndex, startIndex + 16);
    const lines = names.map((name) => name.padStart(2, ' ') + '|');
    chunk.forEach((event, index) => {
      for (let string = 0; string < names.length; string += 1) {
        lines[string] += !event.rest && event.string === string ? cell(event.fret) : '----';
      }
      if ((index + 1) % 4 === 0) {
        for (let line = 0; line < lines.length; line += 1) lines[line] += '|';
      }
    });
    if (chunk.length % 4 !== 0) {
      for (let line = 0; line < lines.length; line += 1) lines[line] += '|';
    }
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

let seed = 20261205;
function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function pick(list) {
  return list[Math.floor(random() * list.length)];
}

let plans = 0;
const tuningKeys = Object.keys(OPEN);
for (let attempt = 0; attempt < 260 && plans < 160; attempt += 1) {
  const key = pick(tuningKeys);
  const open = OPEN[key];
  const capo = Math.floor(random() * 8);
  const position = random() < 0.3 ? null : 1 + Math.floor(random() * 10);
  const count = 3 + Math.floor(random() * 3);
  const midiList = [];
  let ok = true;
  for (let n = 0; n < count; n += 1) {
    let midi = null;
    for (let tries = 0; tries < 60; tries += 1) {
      const low = Math.min(...open) + capo;
      const high = Math.max(...open) + capo + 19;
      const candidateMidi = low + Math.floor(random() * (high - low + 1));
      if (candidates(candidateMidi, open, capo, position).length > 0) {
        midi = candidateMidi;
        break;
      }
    }
    if (midi === null) { ok = false; break; }
    midiList.push(midi);
  }
  if (!ok) continue;

  const input = {
    notes: midiList.map(midiName).join(' '),
    tuning: key,
    custom: CUSTOM[key] || '',
    capo: String(capo),
    position: position === null ? 'auto' : String(position)
  };
  const result = C.check(input);
  const events = result.events;
  assert.equal(events.length, midiList.length);
  for (let i = 0; i < events.length; i += 1) {
    assert.equal(open[events[i].string] + capo + events[i].fret, midiList[i],
      `plan ${plans}: note ${i} sounds as entered`);
  }
  const coreCost = costOf(events, open);
  const minimum = bruteForce(midiList, open, capo, position);
  assert.ok(Math.abs(coreCost - minimum) < 1e-9,
    `plan ${plans}: dynamic program cost ${coreCost} != brute force ${minimum}`);
  assert.equal(result.tab, expectedTab(events, NAMES[key]), `plan ${plans}: tab layout`);
  assert.equal(result.lowestFret, Math.min(...events.map((event) => event.fret)));
  assert.equal(result.highestFret, Math.max(...events.map((event) => event.fret)));
  plans += 1;
}
assert.ok(plans >= 150, `optimiser sweep coverage (${plans} plans)`);

// ---- Rest columns and block wrapping.
const mixed = C.check({ notes: 'E4 - G4 - B4 - - - D5', tuning: 'standard', capo: '0', position: 'auto' });
assert.equal(mixed.notes, 4);
assert.equal(mixed.rests, 5);
assert.equal(mixed.tab.split('\n\n').length, 1);
const restLines = mixed.tab.split('\n');
for (const line of restLines) assert.equal(line.length, restLines[0].length, 'rest blocks stay aligned');
assert.ok(restLines[0].includes('----'), 'rest leaves an empty column');
const twoBlocks = C.check({ notes: Array.from({ length: 17 }, () => 'E4').join(' '), tuning: 'standard', capo: '0', position: 'auto' });
assert.equal(twoBlocks.tab.split('\n\n').length, 2, 'seventeen events wrap into two blocks');
for (const block of twoBlocks.tab.split('\n\n')) {
  const lines = block.split('\n');
  assert.equal(lines.length, 6);
  for (const line of lines) assert.equal(line.length, lines[0].length);
}

// ---- Refusals beyond the catalog cases.
const good = { notes: 'E4', tuning: 'standard', capo: '0', position: 'auto' };
const extra = [
  [Object.assign({}, good, { capo: '3.5' }), 'Capo must be a whole number from 0 to 12.'],
  [Object.assign({}, good, { capo: '' }), 'Capo must be a whole number from 0 to 12.'],
  [Object.assign({}, good, { position: '13' }), 'Position must be 1 to 12, or Auto.'],
  [Object.assign({}, good, { notes: 'C4x' }), 'Token 1 ("C4x") is not a note name like C4, F#3 or Bb2.'],
  [Object.assign({}, good, { notes: 'r r' }), 'Add at least one note: the list contains only rests.'],
  [Object.assign({}, good, { tuning: 'custom', custom: 'E4 H4' }), '"H4" is not a note name like C4, F#3 or Bb2.'],
  [Object.assign({}, good, { tuning: 'custom', custom: 'E4 B3 G3 D3 A2 E2 E4 B3 G3' }),
    'A custom tuning needs 2 to 8 open-string notes, highest line first.']
];
for (const [input, message] of extra) {
  assert.equal(failure(input), message, `extra refusal: ${JSON.stringify(input).slice(0, 80)}`);
}

// ---- Page contract.
for (const id of ['in-tuning', 'in-custom', 'in-capo', 'in-position', 'in-notes', 'tab-form', 'go', 'out', 'err']) {
  assert.ok(html.includes(`id="${id}"`), `field ${id}`);
}
for (const id of ['in-tuning', 'in-capo', 'in-position', 'in-custom', 'in-notes']) {
  assert.ok(html.includes(`<label class="f" for="${id}">`), `label for ${id}`);
}
assert.match(html, /aria-live="polite"/, 'the result region announces changes');
assert.match(html, /role="alert"/, 'the error region is announced');
assert.match(html, /<div id="site-header"><\/div>/, 'the shared header mount is present');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body>'))), 'the page body has no external URLs');
assert.ok(!/\.back\b/.test(html), 'the page adds no back link');
assert.ok(!/src="\/assets\/(?!app|theme-init)/.test(html), 'the page loads only the shared scripts');
assert.ok(html.includes('fret 19'), 'the page note states the fret limit');
assert.ok(html.includes('128'), 'the page note states the token limit');
assert.ok(html.includes('0–12'), 'the page note states the capo range');

console.log(`${slug}: ${record.testCases.length} catalog cases, ${plans} optimiser plans, refusals and page contract ok`);
