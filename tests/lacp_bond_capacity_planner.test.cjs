/* LACP bond capacity planner: pin the aggregation arithmetic against an
   independent model, replay the catalog cases, and check the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'lacp-bond-capacity-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* lacp-core:start */');
const end = html.indexOf('/* lacp-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, html.indexOf('*/', end) + 2);
vm.runInThisContext(coreText + '\n;globalThis.__lacpCore = LacpCore;');
const L = globalThis.__lacpCore;

// ---- Independent model: aggregate is members * speed, only active members
// carry traffic, and capacity survives failure while spare members remain.
const aggregateOf = (members, speed) => members * speed;
const protectedOf = (members, standby, speed) => (members - standby) * speed;
const capacityAfter = (members, standby, speed, lost) =>
  lost <= standby ? protectedOf(members, standby, speed) : (members - lost) * speed;
const run = (input) => L.calculate(input);
const failure = (input) => {
  try { run(input); return null; } catch (error) { return error.message; }
};

// ---- Default plan: 12 Gbps on 10G members takes 2 active links, 1 spare, 3 ports.
const base = run({ mode: 'size', speed: '10', required: '12', standby: '1' });
assert.equal(base.members, 3);
assert.equal(base.active, 2);
assert.equal(base.aggregate, aggregateOf(3, 10));
assert.equal(base.protected, protectedOf(3, 1, 10));
assert.equal(base.primaryText, '3 member links');
assert.equal(base.secondaryText, '2 active + 1 standby at 10 Gbps · 30 Gbps aggregate');
assert.equal(base.aggregateText, '30 Gbps');
assert.equal(base.protectedText, '20 Gbps');
assert.equal(base.singleFlowText, '10 Gbps');
assert.equal(base.shareText, '50.0%');
assert.equal(base.utilizationText, '60.0%');
assert.equal(base.headroomText, '8 Gbps');
assert.equal(base.equation, '2 × 10 Gbps active = 20 Gbps protected; 3 ports in the bundle carry 30 Gbps');
assert.deepEqual(base.losses.map((loss) => [loss.lost, loss.capacity, loss.state]),
  [[1, 20, 'protected'], [2, 10, 'reduced']]);

// ---- Describing an existing bundle never invents a requirement.
const existing = run({ mode: 'describe', speed: '100', members: '8', standby: '2' });
assert.equal(existing.required, null);
assert.equal(existing.utilization, null);
assert.equal(existing.headroom, null);
assert.equal(existing.primaryText, '600 Gbps');
assert.equal(existing.secondaryText, '800 Gbps aggregate · 6 active + 2 standby');
assert.equal(existing.share, 16.7);
assert.deepEqual(existing.losses.map((loss) => loss.state), ['protected', 'protected', 'reduced']);

// ---- Sizing rounds up: every speed/requirement pair lands on whole links.
for (const speed of [1, 2.5, 5, 10, 25, 40, 50, 100, 200, 400]) {
  for (const required of [0.1, 0.75, 1, 2.4, 9.99, 10, 12, 40, 99.5, 100, 128.75, 400, 1000, 3200]) {
    const expectedActive = Math.max(1, Math.ceil(required / speed - 1e-9));
    for (const standby of [0, 1, 2, 4]) {
      const members = expectedActive + standby;
      if (members > 32) continue;
      const result = run({ mode: 'size', speed: String(speed), required: String(required), standby: String(standby) });
      assert.equal(result.active, expectedActive, `active ${speed}G ${required}G`);
      assert.equal(result.members, members, `members ${speed}G ${required}G standby ${standby}`);
      assert.equal(result.aggregate, aggregateOf(members, speed), 'aggregate');
      assert.equal(result.protected, protectedOf(members, standby, speed), 'protected');
      assert.ok(result.protected >= required - 1e-9, 'the plan always meets the requirement');
      if (result.protected - speed < required - 1e-9) assert.equal(result.active, expectedActive, 'no surplus links');
      const described = members >= 2
        ? run({ mode: 'describe', speed: String(speed), members: String(members), standby: String(standby) })
        : result;
      assert.equal(described.protected, result.protected, 'both modes agree on protected capacity');
      assert.equal(described.aggregate, result.aggregate, 'both modes agree on aggregate capacity');
      for (const loss of result.losses) {
        assert.equal(loss.capacity, capacityAfter(members, standby, speed, loss.lost), 'failure curve');
        assert.equal(loss.state, loss.capacity >= result.protected ? 'protected' : (loss.capacity > 0 ? 'reduced' : 'down'));
      }
      assert.deepEqual(result.losses.map((loss) => loss.lost),
        Array.from({ length: Math.min(members, standby + 1) }, (_, index) => index + 1), 'one row per failure step');
    }
  }
}

// ---- The single-flow ceiling is one member link, never the bundle.
for (const members of [2, 3, 4, 6, 8, 12, 24, 32]) {
  const result = run({ mode: 'describe', speed: '10', members: String(members), standby: '0' });
  assert.equal(result.singleFlow, 10, 'one flow stays on one member');
  assert.ok(Math.abs(result.share - 100 / members) < 0.06, 'share of the bundle one flow can use');
  assert.ok(result.singleFlow < result.protected || members === 1, 'a single flow never sees the whole bundle');
}

// ---- A single link is a valid answer to a small requirement.
const single = run({ mode: 'size', speed: '2.5', required: '0.5', standby: '0' });
assert.equal(single.members, 1);
assert.equal(single.primaryText, '1 member link');
assert.equal(single.equation, '1 × 2.5 Gbps active = 2.5 Gbps protected; a single link carries 2.5 Gbps');
assert.ok(single.warnings.some((warning) => warning.includes('no throughput')));

// ---- Refusals.
assert.equal(failure({ mode: 'size', speed: '10', required: '12', standby: '1', members: '4' }) === null, true,
  'members is ignored while sizing');
assert.equal(failure({ mode: 'both', speed: '10', required: '12', standby: '1' }),
  'Choose whether to size a new bundle or describe an existing one.');
assert.equal(failure({ mode: 'describe', speed: '2', members: '4', standby: '0' }),
  'Choose a member link speed from the list.');
assert.equal(failure({ mode: 'size', speed: '10', required: '', standby: '1' }),
  'Enter the throughput the bundle must carry.');
assert.equal(failure({ mode: 'size', speed: '10', required: '0.05', standby: '1' }),
  'Enter a required throughput between 0.1 Gbps and 3,200 Gbps.');
assert.equal(failure({ mode: 'size', speed: '10', required: '3200.1', standby: '0' }),
  'Enter a required throughput between 0.1 Gbps and 3,200 Gbps.');
assert.equal(failure({ mode: 'size', speed: '10', required: '1e3', standby: '0' }),
  'Enter a required throughput between 0.1 Gbps and 3,200 Gbps.');
assert.equal(failure({ mode: 'size', speed: '10', required: '12.345', standby: '0' }),
  'Enter a required throughput between 0.1 Gbps and 3,200 Gbps.');
assert.equal(failure({ mode: 'size', speed: '1', required: '3200', standby: '0' }),
  'A bundle of more than 32 member links is outside this planner; use a higher link speed or a second bundle.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '', standby: '0' }),
  'Enter the number of member links.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '1', standby: '0' }),
  'Enter between 2 and 32 member links.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '33', standby: '0' }),
  'Enter between 2 and 32 member links.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '4.5', standby: '0' }),
  'Enter between 2 and 32 member links.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '4', standby: '4' }),
  'A standby link must leave at least one active member.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '8', standby: '9' }),
  'Enter between 0 and 8 standby links.');
assert.equal(failure({ mode: 'describe', speed: '10', members: '8', standby: '-1' }),
  'Enter between 0 and 8 standby links.');

// ---- Every catalog case still matches the page.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.listed, true);
assert.ok(record.sources.length >= 1 && record.sources.every((source) => /^https:/.test(source.url)), 'sources are https');
assert.ok(record.testCases.length >= 18, 'eighteen documented cases');
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'losses') {
      assert.deepEqual(result.losses.map((loss) => ({ lost: loss.lost, capacity: loss.capacity, state: loss.state })), expected, testCase.name);
    } else if (typeof expected === 'number') {
      assert.ok(Math.abs(result[key] - expected) <= Math.abs(expected) * 1e-9 + 1e-9, `${testCase.name}: ${key}`);
    } else {
      assert.equal(result[key], expected, `${testCase.name}: ${key}`);
    }
  }
}

// ---- Page contract: shared assets, labelled controls, explicit button types.
assert.equal((html.match(/<h1\b/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared shell');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header mount');
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no network references on the page');
for (const id of ['in-mode', 'in-speed', 'in-required', 'in-members', 'in-standby', 'out', 'err', 'warn', 'losses']) {
  assert.ok(html.includes(`id="${id}"`), `control ${id}`);
}
for (const match of html.match(/<(?:input|select)\b[^>]*>/g) || []) {
  const id = (match.match(/id="([^"]+)"/) || [])[1];
  assert.ok(id && html.includes(`for="${id}"`), `label for ${id}`);
}
for (const match of html.match(/<button\b[^>]*>/g) || []) {
  assert.ok(/type="(?:button|submit|reset)"/.test(match), `button type: ${match}`);
}
assert.ok(html.includes('els.mode.addEventListener("change", function(){ syncFields(); run(); })'),
  'the mode switch re-syncs which fields are visible');
assert.ok(html.includes('[els.speed, els.required, els.members, els.standby].forEach'),
  'every control re-runs the plan as it changes');

console.log('lacp-bond-capacity-planner: aggregation, failure curve, single-flow ceiling, refusals, catalog cases and page contract OK');
