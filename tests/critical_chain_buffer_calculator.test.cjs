/* Critical chain buffers: half-up buffer sizing in hundredths, feeding-chain
   latest starts, an independent integer oracle over seeded plans, catalog
   replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'critical-chain-buffer-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* critical-chain-core:start */';
const endMarker = '/* critical-chain-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\s*\(/.test(core), 'the core stays free of DOM and network access');
const C = vm.runInThisContext('(function () {\n' + core + '\nreturn CriticalChainCore;\n})()');

const plain = (value) => JSON.parse(JSON.stringify(value));
const task = (label, safe, aggressive) => ({ label, safe, aggressive });
const feed = (label, safe, aggressive, join) => ({ label, safe, aggressive, join });
const run = (tasks, feeds) => plain(C.compute({ tasks, feeds: feeds || [] }));
const failure = (tasks, feeds) => {
  try { run(tasks, feeds); } catch (error) { return error.message; }
  return null;
};
const close = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * 1e-9 + 1e-12, label + ': ' + actual + ' vs ' + expected);
};

// ---- Constants, defaults and helpers.
assert.equal(C.MAX_TASKS, 30);
assert.equal(C.MAX_FEEDS, 12);
assert.equal(C.MAX_LABEL, 60);
assert.equal(C.MAX_HUNDREDTHS, 100000);
assert.equal(C.MAX_TEXT, '1,000');
assert.equal(C.DEFAULTS.tasks.length, 5);
assert.equal(C.DEFAULTS.feeds.length, 3);
assert.equal(C.DEFAULTS.tasks[0].label, 'Specification');
assert.equal(C.DEFAULTS.feeds[0].join, '4');
assert.equal(C.formatDays(0), '0');
assert.equal(C.formatDays(1), '0.01');
assert.equal(C.formatDays(50), '0.5');
assert.equal(C.formatDays(100), '1');
assert.equal(C.formatDays(1250), '12.5');
assert.equal(C.formatDays(100000), '1,000');
assert.equal(C.formatSigned(-1), '-0.01');
assert.equal(C.formatSigned(-450), '-4.5');
assert.equal(C.formatSigned(0), '0');
assert.equal(C.halfUp(0), 0);
assert.equal(C.halfUp(1), 1);
assert.equal(C.halfUp(2), 1);
assert.equal(C.halfUp(3), 2);
assert.equal(C.halfUp(2800), 1400);
assert.equal(C.readLabel('', 0, 'Task'), 'Task 1');
assert.equal(C.readLabel('   ', 4, 'Feed'), 'Feed 5');
assert.equal(C.readLabel('  Build  ', 0, 'Task'), 'Build');
assert.equal(C.readLabel('x'.repeat(60), 0, 'Task'), 'x'.repeat(60));
assert.throws(() => C.readLabel('x'.repeat(61), 0, 'Task'), /at most 60 characters/);
assert.equal(C.parseDays('8', 'A', 'safe estimate'), 800);
assert.equal(C.parseDays(' 007 ', 'A', 'safe estimate'), 700);
assert.equal(C.parseDays('12.5', 'A', 'safe estimate'), 1250);
assert.equal(C.parseDays('12.50', 'A', 'safe estimate'), 1250);
assert.equal(C.parseDays('0', 'A', 'safe estimate'), 0);
assert.equal(C.parseDays('0.01', 'A', 'safe estimate'), 1);
assert.equal(C.parseDays('1000', 'A', 'safe estimate'), 100000);

// ---- The default example: a 28-day chain, a 14-day buffer and 42 days planned.
const byDefault = run(C.DEFAULTS.tasks, C.DEFAULTS.feeds);
assert.equal(byDefault.taskCount, 5);
assert.equal(byDefault.feedCount, 3);
assert.equal(byDefault.aggressiveTotal, 28);
assert.equal(byDefault.aggressiveTotalText, '28');
assert.equal(byDefault.safeTotal, 56);
assert.equal(byDefault.safeTotalText, '56');
assert.equal(byDefault.safetyStripped, 28);
assert.equal(byDefault.safetyStrippedText, '28');
assert.equal(byDefault.projectBuffer, 14);
assert.equal(byDefault.projectBufferText, '14');
assert.equal(byDefault.plannedDuration, 42);
assert.equal(byDefault.plannedDurationText, '42');
assert.equal(byDefault.summary, 'Aggressive chain 28 days, project buffer 14 days, planned duration 42 days.');
assert.deepEqual(byDefault.warnings, []);
assert.deepEqual(byDefault.tasks.map((row) => row.startText), ['0', '5', '11', '21', '25']);
assert.deepEqual(byDefault.tasks.map((row) => row.safetyText), ['5', '6', '10', '4', '3']);
assert.deepEqual(byDefault.feeds.map((row) => row.label), ['Documentation', 'Equipment order', 'Pilot site']);
assert.deepEqual(byDefault.feeds.map((row) => row.bufferText), ['2.5', '3', '3.5']);
assert.deepEqual(byDefault.feeds.map((row) => row.joinLabel), ['Test', 'Build', 'Handover']);
assert.deepEqual(byDefault.feeds.map((row) => row.joinStartText), ['21', '11', '25']);
assert.deepEqual(byDefault.feeds.map((row) => row.latestStartText), ['13.5', '0', '16.5']);
assert.deepEqual(byDefault.feeds.map((row) => row.fits), [true, true, true]);

// ---- Published model anchors and rounding.
const pmi = run([task('A', '20', '10'), task('B', '16', '8'), task('C', '14', '7'), task('D', '12', '6')]);
assert.equal(pmi.aggressiveTotal, 31);
assert.equal(pmi.safeTotal, 62);
assert.equal(pmi.safetyStripped, 31);
assert.equal(pmi.projectBuffer, 15.5, '31 days of stripped safety halves to 15.5');
assert.equal(pmi.projectBufferText, '15.5');
assert.equal(pmi.plannedDuration, 46.5);

const odd = run([task('T', '1.03', '1')]);
assert.equal(odd.safetyStrippedText, '0.03');
assert.equal(odd.projectBuffer, 0.02, 'half of 0.03 rounds half up to 0.02');
assert.equal(odd.plannedDuration, 1.02);
const half = run([task('T', '1.01', '1')]);
assert.equal(half.safetyStrippedText, '0.01');
assert.equal(half.projectBuffer, 0.01, 'half of 0.01 rounds half up to 0.01');
assert.equal(half.plannedDuration, 1.01);

const singular = run([task('T', '3', '1')]);
assert.equal(singular.summary, 'Aggressive chain 1 day, project buffer 1 day, planned duration 2 days.');

// ---- Feeding chains: buffer before the join, latest start from day zero.
const exact = run([task('A', '4', '2'), task('B', '4', '2')], [feed('F', '3', '1', '2')]);
assert.equal(exact.projectBuffer, 2);
assert.equal(exact.plannedDuration, 6);
assert.equal(exact.feeds[0].buffer, 1);
assert.equal(exact.feeds[0].joinStart, 2);
assert.equal(exact.feeds[0].latestStart, 0, 'latest start of exactly zero still fits');
assert.equal(exact.feeds[0].latestStartText, '0');
assert.equal(exact.feeds[0].fits, true);
assert.deepEqual(exact.warnings, []);

const late = run([task('A', '4', '2'), task('B', '4', '2')], [feed('F', '3.01', '1.01', '2')]);
assert.equal(late.feeds[0].buffer, 1);
assert.equal(late.feeds[0].latestStart, -0.01);
assert.equal(late.feeds[0].latestStartText, '-0.01');
assert.equal(late.feeds[0].fits, false);
assert.deepEqual(late.warnings, ['F would need to start 0.01 days before the project starts to deliver before B.']);

const first = run([task('A', '2', '1')], [feed('F', '2', '1', '1')]);
assert.equal(first.feeds[0].latestStart, -1.5);
assert.equal(first.feeds[0].latestStartText, '-1.5');
assert.deepEqual(first.warnings, ['F would need to start 1.5 days before the project starts to deliver before A.']);

const noSafety = run([task('T', '5', '5')]);
assert.equal(noSafety.projectBuffer, 0);
assert.equal(noSafety.plannedDuration, 5);
assert.equal(noSafety.summary, 'Aggressive chain 5 days, project buffer 0 days, planned duration 5 days.');
assert.deepEqual(noSafety.warnings, ['No safety was stripped from the critical chain, so the project buffer is 0 days.']);

const blank = run([task('', '2', '1'), task('   ', '4', '2')], [feed('', '2', '1', '2')]);
assert.deepEqual(blank.tasks.map((row) => row.label), ['Task 1', 'Task 2']);
assert.equal(blank.feeds[0].label, 'Feed 1');
assert.equal(blank.feeds[0].joinLabel, 'Task 2');
assert.deepEqual(blank.warnings, ['Feed 1 would need to start 0.5 days before the project starts to deliver before Task 2.']);

const fractional = run([task('A', '1.25', '0.5'), task('B', '2.5', '1.25')]);
assert.equal(fractional.aggressiveTotal, 1.75);
assert.equal(fractional.safeTotal, 3.75);
assert.equal(fractional.safetyStripped, 2);
assert.equal(fractional.projectBuffer, 1);
assert.equal(fractional.plannedDuration, 2.75);

// ---- Independent integer oracle over seeded plans.
let seed = 20261221n;
const next = () => {
  seed = (seed * 1103515245n + 12345n) % 2147483648n;
  return Number(seed) / 2147483648;
};
const hundredthsText = (h) => {
  const whole = String(Math.floor(h / 100));
  const frac = h % 100;
  if (frac === 0) return whole;
  if (frac % 10 === 0) return whole + '.' + (frac / 10);
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
const grouped = (h) => {
  const whole = String(Math.floor(h / 100)).replace(/\B(?=(?:\d{3})+(?!\d))/g, ',');
  const frac = h % 100;
  if (frac === 0) return whole;
  if (frac % 10 === 0) return whole + '.' + (frac / 10);
  return whole + '.' + (frac < 10 ? '0' : '') + frac;
};
const signed = (h) => (h < 0 ? '-' + grouped(-h) : grouped(h));
for (let round = 0; round < 300; round += 1) {
  const taskCount = 1 + Math.floor(next() * 30);
  const tasks = [];
  const oracleTasks = [];
  let cursor = 0;
  for (let i = 0; i < taskCount; i += 1) {
    const safe = 1 + Math.floor(next() * 100000);
    const aggressive = next() < 0.05 ? safe : 1 + Math.floor(next() * safe);
    const label = next() < 0.2 ? '' : 'Row ' + (i + 1);
    tasks.push(task(label, hundredthsText(safe), hundredthsText(aggressive)));
    oracleTasks.push({
      label: label.trim() ? label.trim() : 'Task ' + (i + 1),
      safe,
      aggressive,
      safety: safe - aggressive,
      start: cursor
    });
    cursor += aggressive;
  }
  const feedCount = Math.floor(next() * 13);
  const feeds = [];
  const oracleFeeds = [];
  for (let i = 0; i < feedCount; i += 1) {
    const safe = 1 + Math.floor(next() * 100000);
    const aggressive = 1 + Math.floor(next() * safe);
    const join = 1 + Math.floor(next() * taskCount);
    const label = next() < 0.2 ? '' : 'Feed ' + (i + 1);
    feeds.push(feed(label, hundredthsText(safe), hundredthsText(aggressive), String(join)));
    const safety = safe - aggressive;
    const buffer = Math.floor((safety + 1) / 2);
    const joinTask = oracleTasks[join - 1];
    oracleFeeds.push({
      label: label.trim() ? label.trim() : 'Feed ' + (i + 1),
      safe,
      aggressive,
      safety,
      buffer,
      join,
      joinLabel: joinTask.label,
      joinStart: joinTask.start,
      latestStart: joinTask.start - buffer - aggressive
    });
  }
  const safeTotal = oracleTasks.reduce((sum, row) => sum + row.safe, 0);
  const aggressiveTotal = oracleTasks.reduce((sum, row) => sum + row.aggressive, 0);
  const safetyTotal = oracleTasks.reduce((sum, row) => sum + row.safety, 0);
  const projectBuffer = Math.floor((safetyTotal + 1) / 2);
  const planned = aggressiveTotal + projectBuffer;
  const tag = 'sweep ' + round;
  const result = run(tasks, feeds);
  assert.equal(result.taskCount, taskCount, tag + ' task count');
  assert.equal(result.feedCount, feedCount, tag + ' feed count');
  close(result.aggressiveTotal, aggressiveTotal / 100, tag + ' aggressive total');
  assert.equal(result.aggressiveTotalText, grouped(aggressiveTotal), tag + ' aggressive text');
  close(result.safeTotal, safeTotal / 100, tag + ' safe total');
  assert.equal(result.safeTotalText, grouped(safeTotal), tag + ' safe text');
  close(result.safetyStripped, safetyTotal / 100, tag + ' safety total');
  assert.equal(result.safetyStrippedText, grouped(safetyTotal), tag + ' safety text');
  close(result.projectBuffer, projectBuffer / 100, tag + ' buffer');
  assert.equal(result.projectBufferText, grouped(projectBuffer), tag + ' buffer text');
  close(result.plannedDuration, planned / 100, tag + ' planned');
  assert.equal(result.plannedDurationText, grouped(planned), tag + ' planned text');
  for (let i = 0; i < taskCount; i += 1) {
    const row = result.tasks[i];
    assert.equal(row.label, oracleTasks[i].label, tag + ' task label ' + i);
    close(row.safe, oracleTasks[i].safe / 100, tag + ' task safe ' + i);
    close(row.aggressive, oracleTasks[i].aggressive / 100, tag + ' task aggressive ' + i);
    close(row.safety, oracleTasks[i].safety / 100, tag + ' task safety ' + i);
    close(row.start, oracleTasks[i].start / 100, tag + ' task start ' + i);
  }
  const warnings = [];
  if (safetyTotal === 0) warnings.push('No safety was stripped from the critical chain, so the project buffer is 0 days.');
  for (let i = 0; i < feedCount; i += 1) {
    const row = result.feeds[i];
    const want = oracleFeeds[i];
    assert.equal(row.label, want.label, tag + ' feed label ' + i);
    close(row.safe, want.safe / 100, tag + ' feed safe ' + i);
    close(row.aggressive, want.aggressive / 100, tag + ' feed aggressive ' + i);
    close(row.safety, want.safety / 100, tag + ' feed safety ' + i);
    close(row.buffer, want.buffer / 100, tag + ' feed buffer ' + i);
    assert.equal(row.bufferText, grouped(want.buffer), tag + ' feed buffer text ' + i);
    assert.equal(row.join, want.join, tag + ' feed join ' + i);
    assert.equal(row.joinLabel, want.joinLabel, tag + ' feed join label ' + i);
    close(row.joinStart, want.joinStart / 100, tag + ' feed join start ' + i);
    close(row.latestStart, want.latestStart / 100, tag + ' feed latest ' + i);
    assert.equal(row.latestStartText, signed(want.latestStart), tag + ' feed latest text ' + i);
    assert.equal(row.fits, want.latestStart >= 0, tag + ' feed fits ' + i);
    if (want.latestStart < 0) {
      warnings.push(want.label + ' would need to start ' + grouped(-want.latestStart) +
        (want.latestStart === -100 ? ' day' : ' days') + ' before the project starts to deliver before ' + want.joinLabel + '.');
    }
  }
  assert.deepEqual(result.warnings, warnings, tag + ' warnings');
  assert.deepEqual(run(tasks, feeds), result, tag + ' deterministic');
}

// ---- Refusals name the row and field.
const refusals = [
  [[], [], 'Add at least one critical chain task.'],
  [Array.from({ length: 31 }, (_, i) => task('Task ' + (i + 1), '1', '1')), [], 'Up to 30 critical chain tasks can be modelled.'],
  [[task('A', '2', '1')], Array.from({ length: 13 }, (_, i) => feed('Feed ' + (i + 1), '2', '1', '1')), 'Up to 12 feeding chains can be modelled.'],
  [[task('', '', '1')], [], 'Task 1: safe estimate is required.'],
  [[task('Build', '2', '')], [], 'Build: aggressive estimate is required.'],
  [[task('Build', 'two', '1')], [], 'Build: safe estimate must be a number from 0 to 1,000 with at most two decimals.'],
  [[task('Build', '-1', '1')], [], 'Build: safe estimate must be a number from 0 to 1,000 with at most two decimals.'],
  [[task('Build', '1,5', '1')], [], 'Build: safe estimate must be a number from 0 to 1,000 with at most two decimals.'],
  [[task('Build', '1.234', '1')], [], 'Build: safe estimate must be a number from 0 to 1,000 with at most two decimals.'],
  [[task('Build', '1e3', '1')], [], 'Build: safe estimate must be a number from 0 to 1,000 with at most two decimals.'],
  [[task('Build', '1000.01', '1')], [], 'Build: safe estimate is above the maximum of 1,000.'],
  [[task('Build', '1', '0')], [], 'Build: aggressive estimate must be greater than zero.'],
  [[task('Build', '1', '2')], [], 'Build: safe estimate must be at least the aggressive estimate.'],
  [[task('x'.repeat(61), '1', '1')], [], 'Labels can be at most 60 characters.'],
  [[task('Build', '2', '1')], [feed('Docs', '2', '1', '')], 'Docs: join task must be one of the critical chain tasks.'],
  [[task('Build', '2', '1')], [feed('Docs', '2', '1', '0')], 'Docs: join task must be one of the critical chain tasks.'],
  [[task('Build', '2', '1')], [feed('Docs', '2', '1', '2')], 'Docs: join task must be one of the critical chain tasks.'],
  [[task('Build', '2', '1')], [feed('Docs', '2', '1', 'x')], 'Docs: join task must be one of the critical chain tasks.']
];
for (const [tasks, feeds, message] of refusals) {
  assert.equal(failure(tasks, feeds), message, 'refusal for ' + JSON.stringify(tasks).slice(0, 90));
}

// ---- Catalog record and replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 3142, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2880, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'one page per listed tool');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Critical Chain Buffer Calculator');
assert.equal(record.category, 'Personal Productivity');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 120, 'description is descriptive');
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays compact');
assert.ok(record.method.length > 1200, 'method documented');
for (const token of ['0 to 1,000', 'two decimals', 'half up', 'hundredths', '30', '12', 'feeding buffer']) {
  assert.ok(record.method.includes(token), 'method states ' + token);
}
assert.equal(record.sources.length, 3, 'three references');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
assert.ok(record.sources.some((source) => /en\.wikipedia\.org\/wiki\/Critical_chain_project_management/.test(source.url)), 'Wikipedia critical chain cited');
assert.ok(record.sources.some((source) => /pmi\.org\/learning\/library\/drum-buffer-rope-critical-chain-buffering-8526/.test(source.url)), 'PMI buffering paper cited');
assert.ok(record.sources.some((source) => /download\.microsoft\.com/.test(source.url)), 'IIL estimating paper cited');
assert.equal(record.testCases.length, 36, 'catalog case count');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8, 'golden cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 8, 'boundary cases');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 20, 'validation cases');
for (const testCase of record.testCases) {
  if (testCase.kind === 'validation') {
    assert.equal(failure(testCase.input.tasks, testCase.input.feeds), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.tasks, testCase.input.feeds);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (typeof expected === 'number') {
      close(result[key], expected, testCase.name + ' ' + key);
    } else {
      assert.deepEqual(plain(result[key]), expected, testCase.name + ' ' + key);
    }
  }
}

// ---- The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['personal-productivity', 'estimation-calculation', 'critical-chain', 'ccpm', 'project-buffer', 'feeding-buffer', 'buffer-management', 'scheduling']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const blob = [tool.slug, tool.name].concat(tool.aliases || []).join(' | ');
  assert.ok(!/critical chain|ccpm|project buffer|feeding buffer|goldratt/i.test(blob), 'no other tool claims critical chain buffering: ' + tool.slug);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Personal Productivity').length, 83, 'Personal Productivity count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markup = html.replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '');
const markupIds = new Set([...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const scriptIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(scriptIds.length >= 8, 'the page looks up its controls');
for (const id of scriptIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal(scriptIds.length, new Set(scriptIds).size, 'no duplicate element lookups');
assert.equal(/<meta name="description" content="([^"]+)">/.exec(html)[1], record.description, 'meta description matches the catalog');
assert.equal(/<meta name="vt:guidance" content="([^"]+)">/.exec(html)[1], record.guidance, 'meta guidance matches the catalog');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-labelledby="tasks-title"/.test(html), 'the task table is labelled by its own title');
assert.ok(/aria-labelledby="feeds-title"/.test(html), 'the feeding table is labelled by its own title');
assert.ok(/<thead>[\s\S]*<th scope="col">Task<\/th>[\s\S]*<th scope="col">Starts \(days\)<\/th>/.test(html), 'task table headers exist');
assert.ok(/<thead>[\s\S]*<th scope="col">Feeding buffer \(days\)<\/th>[\s\S]*<th scope="col">Latest start \(days\)<\/th>/.test(html), 'feeding table headers exist');
assert.ok(/setAttribute\("aria-label"/.test(html), 'dynamic inputs are labelled');
assert.ok(/inputMode = "decimal"/.test(html), 'a decimal keyboard is offered on touch');
assert.ok(/createElement\("select"\)/.test(html), 'the join task is a select');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/var\(--on-accent/.test(html), 'accent text colour comes from the theme');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/\son[a-z]+\s*=/i.test(html) === false, 'no inline event handlers');
for (const tag of markup.match(/<button\b[^>]*>/gi) || []) {
  assert.ok(/\btype="(?:button|submit)"/.test(tag), 'button has an explicit type: ' + tag);
}

console.log('critical chain buffer calculator: half-up buffers, feeding-chain latest starts, an integer oracle over 300 seeded plans, 36 catalog cases and the page contract pass');
