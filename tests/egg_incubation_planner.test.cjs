/* Egg incubation planner: replays every catalog case, re-counts every milestone
   with an independent civil-date algorithm, and pins the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'egg-incubation-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* egg-incubation-core:start */';
const endMarker = '/* egg-incubation-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EggIncubationCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 3138, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2876, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Home & Garden').length, 80, 'Home & Garden count');
assert.equal(entry.name, 'Egg Incubation & Hatch Planner', 'name');
assert.equal(entry.category, 'Home & Garden', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 33, `expected 33 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 12, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'boundaries pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 13, 'refusals pinned');
assert.equal(entry.sources.length, 3, 'three sources');
assert.ok(entry.sources.every((source) => /^https:\/\//.test(source.url || '')), 'sources are absolute https');
assert.ok(entry.sources.some((source) => /important-incubation-factors$/.test(source.url || '')), 'the MSU incubation table is cited');
assert.ok(entry.sources.some((source) => /incubation-duration-periods$/.test(source.url || '')), 'the MSU duration page is cited');
assert.ok(entry.sources.some((source) => /hatching-eggs-home-fs-1114$/.test(source.url || '')), 'the Maryland guide is cited');
assert.ok(/day 0/.test(entry.method), 'method names day 0');
assert.ok(/last turn/i.test(entry.method), 'method names the last turn');
assert.ok(/21 days|day 21/.test(entry.method), 'method gives the chicken period');
assert.ok(/hatch/.test(entry.description), 'description names the hatch');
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

const flat = (result) => ({
  setDate: result.setDate,
  setWeekday: result.setWeekday,
  hatchDate: result.hatchDate,
  hatchWeekday: result.hatchWeekday,
  lastTurnDate: result.lastTurnDate,
  lastTurnWeekday: result.lastTurnWeekday,
  lastTurnDay: result.lastTurnDay,
  days: result.days,
  minDays: result.minDays,
  maxDays: result.maxDays,
  windowStart: result.windowStart,
  windowEnd: result.windowEnd,
  eggs: result.eggs,
  rate: result.rate,
  chicks: result.chicks,
  daysLeft: result.daysLeft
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
    assert.ok(Object.prototype.hasOwnProperty.call(values, key), `${label}: unknown field ${key}`);
    assert.equal(values[key], value, `${label}: ${key}`);
  }
  assert.equal(result.milestones.length, 3, `${label}: three milestones`);
  assert.equal(result.milestones.map((item) => item.key).join(','), 'set,lastTurn,hatch', `${label}: milestone order`);
  assert.ok(Array.isArray(result.notes) && result.notes.length >= 1, `${label}: notes`);
}

// ---- An independent civil-calendar count, with no Date object involved.
function daysFromCivil(year, month, day) {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(number) {
  const z = number + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return [y + (month <= 2 ? 1 : 0), month, day];
}

const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (value) => (value < 10 ? '0' : '') + value;
const iso = (number) => {
  const [year, month, day] = civilFromDays(number);
  return `${year}-${pad(month)}-${pad(day)}`;
};
const weekday = (number) => NAMES[(((number + 4) % 7) + 7) % 7];

// ---- Every species, every set date of two years, held to the civil count.
const species = C.SPECIES;
assert.equal(species.length, 10, 'ten species');
assert.equal(new Set(species.map((item) => item.key)).size, 10, 'species keys are unique');
assert.equal(new Set(species.map((item) => item.name)).size, 10, 'species names are unique');
for (const item of species) {
  assert.ok(item.min <= item.days && item.days <= item.max, `${item.key}: the usual period sits inside the range`);
  assert.ok(item.lastTurn > 0 && item.lastTurn < item.days, `${item.key}: the last turn comes before the hatch`);
  assert.ok(item.lastTurn <= item.min - 2, `${item.key}: turning stops inside the last days before hatch`);
}

const base = daysFromCivil(2026, 1, 1);
let plans = 0;
for (const item of species) {
  for (let offset = 0; offset < 731; offset += 1) {
    const setNumber = base + offset;
    const todayNumber = setNumber + ((offset * 5) % 40) - 10;
    const eggs = 1 + ((offset * 7) % 60);
    const rate = (offset * 37) % 101;
    const input = {
      species: item.key,
      setDate: iso(setNumber),
      eggs: String(eggs),
      rate: String(rate),
      today: iso(todayNumber)
    };
    const result = C.run(input);
    const label = `${item.key} set ${input.setDate}`;

    assert.equal(result.setDate, iso(setNumber), `${label}: set date`);
    assert.equal(result.setWeekday, weekday(setNumber), `${label}: set weekday`);
    assert.equal(result.hatchDate, iso(setNumber + item.days), `${label}: hatch date`);
    assert.equal(result.hatchWeekday, weekday(setNumber + item.days), `${label}: hatch weekday`);
    assert.equal(result.lastTurnDate, iso(setNumber + item.lastTurn), `${label}: last turn date`);
    assert.equal(result.lastTurnWeekday, weekday(setNumber + item.lastTurn), `${label}: last turn weekday`);
    assert.equal(result.lastTurnDay, item.lastTurn, `${label}: last turn day number`);
    assert.equal(result.days, item.days, `${label}: period`);
    assert.equal(result.minDays, item.min, `${label}: shortest period`);
    assert.equal(result.maxDays, item.max, `${label}: longest period`);
    assert.equal(result.windowStart, iso(setNumber + item.min), `${label}: window opens`);
    assert.equal(result.windowEnd, iso(setNumber + item.max), `${label}: window closes`);
    assert.equal(result.eggs, eggs, `${label}: eggs`);
    assert.equal(result.rate, rate, `${label}: rate`);
    assert.equal(result.chicks, Math.round(eggs * rate / 100), `${label}: chicks`);
    assert.equal(result.daysLeft, setNumber + item.days - todayNumber, `${label}: days left`);

    // The milestones repeat the same three dates in order.
    assert.equal(result.milestones[0].date, iso(setNumber), `${label}: milestone 0`);
    assert.equal(result.milestones[1].date, iso(setNumber + item.lastTurn), `${label}: milestone 1`);
    assert.equal(result.milestones[2].date, iso(setNumber + item.days), `${label}: milestone 2`);
    assert.ok(daysFromCivil(...result.hatchDate.split('-').map(Number)) >
      daysFromCivil(...result.lastTurnDate.split('-').map(Number)), `${label}: the last turn precedes the hatch`);

    // Shifting the set date by one day shifts every date by one day.
    const shifted = C.run(Object.assign({}, input, { setDate: iso(setNumber + 1), today: iso(todayNumber + 1) }));
    assert.equal(shifted.hatchDate, iso(setNumber + item.days + 1), `${label}: one day later hatches one day later`);
    assert.equal(shifted.lastTurnDate, iso(setNumber + item.lastTurn + 1), `${label}: the last turn shifts too`);
    assert.equal(shifted.daysLeft, result.daysLeft, `${label}: a day later and a day further on keeps the countdown`);
    plans += 1;
  }
}
assert.ok(plans > 7000, `the grid covers ${plans} plans`);

// ---- The defaults: a dozen chicken eggs set today, three weeks to the hatch.
const defaults = C.run({
  species: 'chicken',
  setDate: '2026-12-14',
  eggs: '12',
  rate: '75',
  today: '2026-12-14'
});
assert.equal(defaults.hatchDate, '2027-01-04', 'default hatch date');
assert.equal(defaults.hatchWeekday, 'Monday', 'default hatch weekday');
assert.equal(defaults.lastTurnDate, '2027-01-01', 'default last turn');
assert.equal(defaults.lastTurnDay, 18, 'default last turn day');
assert.equal(defaults.chicks, 9, 'default chicks');
assert.equal(defaults.daysLeft, 21, 'default countdown');
assert.equal(defaults.notes.length, 2, 'a chicken note and a countdown note');
assert.ok(/day 7 to day 10/.test(defaults.notes.join(' ')), 'candling is mentioned');

// ---- A species with a published range reports the window and says so.
const goose = C.run({ species: 'goose', setDate: '2026-12-14', eggs: '6', rate: '50', today: '2026-12-14' });
assert.equal(goose.hatchDate, '2027-01-16', 'goose hatch date');
assert.equal(goose.windowStart, '2027-01-11', 'goose window opens');
assert.equal(goose.windowEnd, '2027-01-17', 'goose window closes');
assert.equal(goose.chicks, 3, 'six goose eggs at half');
assert.ok(/day 28 to day 34/.test(goose.notes[0]), 'the range is explained');
assert.equal(goose.notes.length, 3, 'range, countdown and candling notes');

// ---- A hatch in the past, on the day and tomorrow read differently.
const past = C.run({ species: 'duck', setDate: '2026-11-01', eggs: '3', rate: '0', today: '2026-12-14' });
assert.equal(past.chicks, 0, 'no chicks at zero percent');
assert.equal(past.daysLeft, -15, 'fifteen days past the hatch');
assert.ok(/passed 15 days ago/.test(past.notes.join(' ')), 'a past hatch is dated');
const today = C.run({ species: 'chicken', setDate: '2026-12-14', eggs: '1', rate: '100', today: '2027-01-04' });
assert.equal(today.daysLeft, 0, 'hatch day is today');
assert.ok(/hatch day is today/.test(today.notes.join(' ')), 'hatch day wording');
const tomorrow = C.run({ species: 'chicken', setDate: '2026-12-14', eggs: '1', rate: '100', today: '2027-01-03' });
assert.equal(tomorrow.daysLeft, 1, 'one day left');
assert.ok(/1 day away/.test(tomorrow.notes.join(' ')), 'one day wording');

// ---- Without a reference date the countdown is left out rather than guessed.
const bare = C.run({ species: 'chicken', setDate: '2026-12-14', eggs: '12', rate: '75' });
assert.equal(bare.daysLeft, null, 'no countdown without a reference date');
assert.equal(bare.notes.length, 1, 'only the candling note');

// ---- Refusals the catalog does not already pin.
for (const [over, message] of [
  [{ setDate: '2026-12-14T00:00:00Z' }, 'Set date must be a date in YYYY-MM-DD form.'],
  [{ setDate: '2026-1-4' }, 'Set date must be a date in YYYY-MM-DD form.'],
  [{ setDate: '2026-13-01' }, 'Set date must be a real calendar date.'],
  [{ setDate: undefined }, 'Set date must be a date in YYYY-MM-DD form.'],
  [{ eggs: '1.5' }, 'Eggs set must be a whole number from 1 to 1000.'],
  [{ rate: '' }, 'Expected hatch rate must be a whole number from 0 to 100.'],
  [{ rate: '75%' }, 'Expected hatch rate must be a whole number from 0 to 100.'],
  [{ today: '2026-12-32' }, 'Today must be a real calendar date.']
]) {
  const input = Object.assign({ species: 'chicken', setDate: '2026-12-14', eggs: '12', rate: '75' }, over);
  assert.throws(() => C.run(input), (error) => error.message === message, JSON.stringify(over));
}
assert.equal(C.run({ species: 'chicken', setDate: ' 2026-12-14 ', eggs: ' 12 ', rate: ' 75 ' }).hatchDate,
  '2027-01-04', 'padded values are read');

// ---- Page contract: a labelled form, one action, a live result region.
assert.ok(/<form id="hatch-form"/.test(html), 'form present');
for (const id of ['in-species', 'in-set', 'in-eggs', 'in-rate']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<select[^>]*id="in-species"/.test(html), 'species is a select');
assert.ok(/<input[^>]*type="date"[^>]*id="in-set"/.test(html), 'the set date is a date field');
assert.ok(/<button[^>]*type="submit"/.test(html), 'submit button');
assert.ok(/<button[^>]*type="button"[^>]*id="reset"/.test(html), 'reset button');
assert.ok(/id="out"[^>]*aria-live="polite"/.test(html) || /aria-live="polite"[^>]*id="out"/.test(html), 'result region is live');
assert.ok(/role="alert"/.test(html), 'error region is announced');
assert.ok(!/https?:\/\//.test(html), 'the page loads no external origin');
assert.ok(/<meta name="viewport"/.test(html), 'viewport meta');
assert.ok(/<h1>/.test(html), 'page heading');
assert.ok(!/class="[^"]*\bback\b/.test(html), 'no page-level back link');
assert.ok(!/<script[^>]+src="\/assets\/(?!theme-init|app)/.test(html), 'only the shared scripts load');
assert.ok(html.lastIndexOf('EggIncubationCore.run(') > html.indexOf('egg-incubation-core:end'), 'the UI reads the core');

console.log(`egg-incubation-planner: ${entry.testCases.length} catalog cases, ${plans} grid plans and the page contract ok`);
