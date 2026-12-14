/* DMX512 patch planner: replays every catalog case, re-walks the address line
   independently of the page core, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'dmx-patch-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* dmx-patch-core:start */';
const endMarker = '/* dmx-patch-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DmxPatchCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2965, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2703, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Design').length, 76, 'Design count');
assert.equal(entry.category, 'Design', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 34, `expected 34 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 11, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 15, 'refusals pinned');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url || '')), 'sources are absolute https');
assert.ok(entry.sources.some((source) => /published_docs\.php$/.test(source.url || '')), 'the E1.11 index is cited');
assert.ok(entry.sources.some((source) => /DMX512$/.test(source.url || '')), 'the 512-channel reference is cited');
assert.ok(/512/.test(entry.method) && /universe/.test(entry.method), 'method names the universe size');
assert.ok(typeof entry.method === 'string', 'method is a plain string');
assert.ok(/universe/.test(entry.description), 'description names the universe');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
const lowerAliases = entry.aliases.map((value) => value.toLowerCase());
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!lowerAliases.includes(alias.toLowerCase()), `alias ${alias} claimed by ${other.slug}`);
  }
}

const close = (actual, expected, label, tolerance = 0.02) => {
  assert.equal(typeof actual, 'number', `${label}: not a number`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
};

const flat = (result) => ({
  universes: result.universes,
  firstUniverse: result.first.universe,
  firstAddress: result.first.address,
  lastUniverse: result.last.universe,
  lastAddress: result.last.address,
  lastEnd: result.last.end,
  totalChannels: result.totalChannels,
  usedLast: result.usedLast,
  freeLast: result.freeLast,
  usedPctLast: result.usedPctLast,
  nextUniverse: result.next ? result.next.universe : null,
  nextAddress: result.next ? result.next.address : null
});

// ---- Catalog cases: every golden, boundary and refusal replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  const error = testCase.expected && testCase.expected.error;
  if (error) {
    assert.throws(() => C.run(testCase.input), (thrown) => thrown.message === error, label);
    continue;
  }
  const result = C.run(testCase.input);
  const values = flat(result);
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number' && typeof values[key] === 'number' && key === 'usedPctLast') {
      close(values[key], value, `${label}: ${key}`, 0.05);
    } else if (typeof value === 'number') {
      assert.equal(values[key], value, `${label}: ${key}`);
    } else {
      assert.equal(values[key], value, `${label}: ${key}`);
    }
  }
  assert.ok(Array.isArray(result.notes), `${label}: notes array`);
  assert.ok(Array.isArray(result.segments) && result.segments.length === result.universes,
    `${label}: one segment per universe`);
  assert.equal(result.segments.reduce((sum, segment) => sum + segment.count, 0), Number(testCase.input.count),
    `${label}: every fixture placed once`);
}

const base = { universe: '1', start: '1', count: '6', footprint: '16', gap: '0' };
const run = (over) => C.run(Object.assign({}, base, over));

// ---- An independent walk of the same address line.
function walk(input) {
  const total = 512;
  const startAddress = Number(input.start);
  const count = Number(input.count);
  const footprint = Number(input.footprint);
  const gap = Number(input.gap);
  let universe = Number(input.universe);
  let address = startAddress;
  const placed = [];
  for (let index = 1; index <= count; index += 1) {
    if (address + footprint - 1 > total) {
      universe += 1;
      address = 1;
    }
    const end = address + footprint - 1;
    placed.push({ index, universe, address, end });
    address = end + 1 + gap;
  }
  return placed;
}

function audit(result, input) {
  const placed = walk(input);
  const footprint = Number(input.footprint);
  const gap = Number(input.gap);
  const universes = placed[placed.length - 1].universe - placed[0].universe + 1;
  const first = placed[0];
  const last = placed[placed.length - 1];

  assert.equal(result.universes, universes, 'universes');
  assert.equal(result.first.universe, first.universe, 'first universe');
  assert.equal(result.first.address, first.address, 'first address');
  assert.equal(result.last.universe, last.universe, 'last universe');
  assert.equal(result.last.address, last.address, 'last address');
  assert.equal(result.last.end, last.end, 'last channel');
  assert.equal(result.totalChannels, Number(input.count) * footprint, 'channels patched');
  assert.equal(result.usedLast, last.end, 'channels used in the last universe');
  assert.equal(result.freeLast, 512 - last.end, 'free channels');
  close(result.usedPctLast, (last.end / 512) * 100, 'universe usage share', 0.06);
  assert.equal(result.segments.length, universes, 'segments match universes');
  for (const segment of result.segments) {
    const members = placed.filter((slot) => slot.universe === segment.universe);
    assert.equal(segment.count, members.length, 'segment fixture count');
    assert.equal(segment.first, members[0].address, 'segment first address');
    assert.equal(segment.last, members[members.length - 1].address, 'segment last address');
    assert.equal(segment.end, members[members.length - 1].end, 'segment end channel');
    assert.equal(segment.fromFixture, members[0].index, 'segment first fixture');
    assert.equal(segment.toFixture, members[members.length - 1].index, 'segment last fixture');
    assert.equal(segment.free, 512 - segment.end, 'segment free channels');
    assert.ok(segment.end <= 512 && segment.first >= 1, 'addresses stay inside the universe');
  }
  assert.equal(result.breaks.length, universes - 1, 'one break per extra universe');
  assert.equal(result.breaks.reduce((sum, item) => sum + 1, 0), universes - 1, 'breaks count');
  for (const item of result.breaks) {
    const member = placed.find((slot) => slot.index === item.fixture);
    assert.equal(member.address, 1, 'a break is the fixture that starts at address 1');
    assert.equal(item.universe, member.universe, 'the break names its universe');
  }
  // Every fixture occupies its footprint, gaps are respected and no fixture spans a universe.
  for (let index = 1; index < placed.length; index += 1) {
    const previous = placed[index - 1];
    const current = placed[index];
    if (current.universe === previous.universe) {
      assert.equal(current.address, previous.end + 1 + gap, 'consecutive addresses inside a universe');
    } else {
      assert.equal(current.address, 1, 'a wrap starts at address 1');
      assert.ok(previous.end + gap + footprint > 512, 'the wrap was necessary');
    }
  }
  // Next free address carries the gap and rolls over the boundary.
  if (last.end + 1 + gap <= 512) {
    assert.equal(result.next.universe, last.universe, 'next address stays in the universe');
    assert.equal(result.next.address, last.end + 1 + gap, 'next free address');
  } else if (last.universe + 1 <= 63999) {
    assert.equal(result.next.universe, last.universe + 1, 'next address opens the next universe');
    assert.equal(result.next.address, 1, 'the next universe starts at address 1');
  } else {
    assert.equal(result.next, null, 'no address past the last universe');
  }
}

// ---- A grid of universes, starts, footprints, counts and gaps, held to the walk.
const footprints = ['1', '2', '3', '4', '6', '8', '12', '16', '24', '32', '40', '48', '64', '96', '128', '200', '256', '511', '512'];
const gaps = ['0', '0', '1', '2', '4', '8', '16', '64', '200', '511'];
let plans = 0;
let refused = 0;
for (const footprint of footprints) {
  for (const gap of gaps) {
    for (let step = 0; step < 60; step += 1) {
      const startAddress = ((step * 89) % 512) + 1;
      const count = ((step * 7) % 40) + 1;
      const universe = 1 + ((step * 13) % 50);
      const input = {
        universe: String(universe),
        start: String(startAddress),
        count: String(count),
        footprint,
        gap
      };
      if (startAddress + Number(footprint) - 1 > 512) {
        assert.throws(() => C.run(input), (error) => /past the end of the universe/.test(error.message),
          'an overflowing first fixture is refused');
        refused += 1;
        continue;
      }
      audit(C.run(input), input);
      plans += 1;
    }
  }
}
assert.ok(plans > 8000, `the grid covers ${plans} plans`);
assert.ok(refused > 100, `the grid covers ${refused} refusals`);

// ---- The default plan puts six 16-channel fixtures on channels 1-96.
const defaults = run({});
assert.equal(defaults.universes, 1, 'one universe');
assert.equal(defaults.first.universe, 1, 'first fixture universe');
assert.equal(defaults.first.address, 1, 'first fixture address');
assert.equal(defaults.last.universe, 1, 'last fixture universe');
assert.equal(defaults.last.address, 81, 'last fixture address');
assert.equal(defaults.last.end, 96, 'last fixture end channel');
assert.equal(defaults.freeLast, 416, 'channels left');
assert.equal(defaults.totalChannels, 96, 'channels patched');
assert.equal(defaults.next.universe, 1, 'next universe');
assert.equal(defaults.next.address, 97, 'next free address');
assert.equal(defaults.notes.length, 0, 'nothing to warn about');

// ---- A wrap moves the fixture to address 1 of the next universe and says which one.
const wrapped = run({ count: '14', footprint: '40' });
assert.equal(wrapped.universes, 2, 'two universes');
assert.equal(wrapped.last.universe, 2, 'the last fixture is in universe 2');
assert.equal(wrapped.last.address, 41, 'fixtures 13 and 14 sit at 1 and 41');
assert.equal(wrapped.last.end, 80, 'channels 1-80 of universe 2');
assert.equal(wrapped.breaks.length, 1, 'one break');
assert.equal(wrapped.breaks[0].fixture, 13, 'fixture 13 opens universe 2');
assert.equal(wrapped.breaks[0].universe, 2, 'the break names universe 2');
assert.ok(/Fixture 13 opens universe 2/.test(wrapped.notes[0]), 'the wrap is explained');
assert.ok(/32 channels were left/.test(wrapped.notes[0]), 'the note gives the channels left');
assert.equal(wrapped.segments.length, 2, 'two segments');
assert.equal(wrapped.segments[0].count, 12, 'twelve fixtures in universe 1');
assert.equal(wrapped.segments[1].count, 2, 'two fixtures in universe 2');

// ---- A gap is charged after every fixture but the last.
const gapped = run({ count: '5', footprint: '8', gap: '8' });
assert.equal(gapped.last.universe, 1, 'gapped batch stays in universe 1');
assert.equal(gapped.last.address, 65, 'gaps push the fixtures along');
assert.equal(gapped.last.end, 72, 'last gapped fixture ends at 72');
assert.equal(gapped.totalGap, 32, 'four gaps of eight channels');
assert.equal(gapped.freeLast, 440, 'channels left after the gapped batch');

// ---- A universe that ends exactly on 512 rolls the next free address over.
const exact = run({ start: '497', count: '1' });
assert.equal(exact.last.end, 512, 'ends on the boundary');
assert.equal(exact.freeLast, 0, 'no channel left');
assert.equal(exact.next.universe, 2, 'the next fixture opens universe 2');
assert.equal(exact.next.address, 1, 'the next universe starts at address 1');
assert.ok(/less than one 16-channel fixture/.test(exact.notes.join(' ')), 'the full universe is called out');

// ---- Universes never shrink when the batch grows, tightens or starts later.
let previous = 0;
for (const count of ['1', '5', '10', '20', '40', '80']) {
  const universes = run({ count, footprint: '24' }).universes;
  assert.ok(universes >= previous, `more fixtures never need fewer universes (${count})`);
  previous = universes;
}
previous = 0;
for (const footprint of ['1', '4', '16', '64', '256', '512']) {
  const universes = run({ footprint, count: '10' }).universes;
  assert.ok(universes >= previous, `a larger footprint never needs fewer universes (${footprint})`);
  previous = universes;
}
assert.ok(run({ count: '512', footprint: '1' }).universes === 1, '512 single-channel fixtures fill one universe');
assert.equal(run({ count: '512', footprint: '2' }).universes, 2, '512 two-channel fixtures need two universes');

// ---- Integer input only: text, signs and exponents are refused with the field named.
for (const [field, value, message] of [
  ['start', '0', 'Start address must be a whole number from 1 to 512.'],
  ['start', '513', 'Start address must be a whole number from 1 to 512.'],
  ['start', '1e2', 'Start address must be a whole number from 1 to 512.'],
  ['universe', '0', 'Universe must be a whole number from 1 to 63999.'],
  ['universe', '70000', 'Universe must be a whole number from 1 to 63999.'],
  ['count', '0', 'Fixture count must be a whole number from 1 to 512.'],
  ['count', 'six', 'Fixture count must be a whole number from 1 to 512.'],
  ['footprint', '0', 'Channels per fixture must be a whole number from 1 to 512.'],
  ['footprint', '16ch', 'Channels per fixture must be a whole number from 1 to 512.'],
  ['gap', '512', 'Gap must be a whole number from 0 to 511.'],
  ['gap', '-1', 'Gap must be a whole number from 0 to 511.'],
  ['start', '', 'Start address must be a whole number from 1 to 512.']
]) {
  assert.throws(() => run({ [field]: value }), (error) => error.message === message, `${field}=${value}`);
}
assert.equal(run({ start: ' 7 ' }).first.address, 7, 'a padded number is read');
assert.throws(() => run({ start: '500', footprint: '16' }),
  (error) => error.message === 'A 16-channel fixture at address 500 would end at channel 515, past the end of the universe. The last address it fits at is 497.',
  'an overflowing first fixture is refused');
assert.throws(() => run({ universe: '63999', count: '2', footprint: '512' }),
  (error) => /Universe numbers would run past 63999/.test(error.message),
  'a plan past the highest universe is refused');
assert.equal(run({ universe: '63998', count: '2', footprint: '512' }).universes, 2, 'the highest universes still work');

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="dmx-form"/.test(html), 'form present');
for (const id of ['in-universe', 'in-start', 'in-count', 'in-footprint', 'in-gap']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html), 'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');
assert.ok(/<h1>/.test(html), 'page heading');
assert.ok(!/class="[^\"]*\bback\b/.test(html), 'no page-level back link');
assert.ok(!/<script[^>]+src="\/assets\/(?!theme-init|app)/.test(html), 'only the shared scripts load');

console.log(`dmx-patch-planner: ${entry.testCases.length} catalog cases, ${plans} grid plans, ${refused} refusals and the page contract ok`);
