/* Regression checks for the PgBouncer Pool Sizing Planner: catalog cases, the
   connection-budget identities, the status rules, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pgbouncer-pool-sizing-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* pgbouncer-pool-core:start */');
const end = html.indexOf('/* pgbouncer-pool-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* pgbouncer-pool-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PgBouncerPoolCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'PgBouncer Pool Sizing Planner');
assert.equal(record.category, 'IT & Networking', 'category');
assert.equal(record.subcategory, 'Databases', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['default_pool_size', 'reserve_pool_size', 'superuser_reserved_connections',
  'max_client_conn', 'reserved_connections', 'effective spindle', 'session pooling', 'file-descriptor']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 3);
assert.ok(record.sources.some((source) => source.url === 'https://www.pgbouncer.org/config.html'), 'PgBouncer config is cited');
assert.ok(record.sources.some((source) => source.url === 'https://wiki.postgresql.org/wiki/Number_Of_Database_Connections'), 'the wiki formula is cited');
assert.ok(record.sources.some((source) => source.url === 'https://www.postgresql.org/docs/current/runtime-config-connection.html'), 'the PostgreSQL connection settings are cited');
assert.ok(record.sources.every((source) => source.title.length > 40 && /^https:\/\//.test(source.url)), 'every source carries a title and a URL');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 4);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and nothing else claims the same capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /pgbouncer|connection\s*pool|pool_mode/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record budgets PostgreSQL server pools');

// ---- Catalog totals and the IT & Networking count.
assert.equal(catalog.tools.length, 3132, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2870, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 83, 'IT & Networking count');

const close = (actual, expected, message) => {
  assert.ok(Number.isFinite(actual), `${message}: not a finite number`);
  assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);
};

for (const testCase of record.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(
      () => C.plan(testCase.input),
      (error) => {
        assert.equal(error.message, testCase.expected.error, `${label}: wrong refusal`);
        return true;
      },
      `${label}: expected a refusal`
    );
    continue;
  }
  const result = C.plan(testCase.input);
  const want = testCase.expected;
  assert.equal(result.pools, want.pools, `${label}: pools`);
  assert.equal(result.perPool, want.perPool, `${label}: connections per pool`);
  assert.equal(result.serverPerInstance, want.serverPerInstance, `${label}: per-instance servers`);
  assert.equal(result.totalServers, want.totalServers, `${label}: total servers`);
  assert.equal(result.usable, want.usable, `${label}: usable budget`);
  assert.equal(result.headroom, want.headroom, `${label}: headroom`);
  assert.equal(result.largestPoolSize, want.largestPoolSize, `${label}: largest pool size`);
  assert.equal(result.cpuTarget, want.cpuTarget, `${label}: CPU target`);
  assert.equal(result.clientsTotal, want.clientsTotal, `${label}: clients`);
  close(result.clientRatio, want.clientRatio, `${label}: client ratio`);
  assert.equal(result.descriptors, want.descriptors, `${label}: descriptors`);
  assert.equal(result.servedClients, want.servedClients, `${label}: served clients`);
  assert.equal(result.status, want.status, `${label}: status`);
}

// ---- Defaults are the page's own starting point.
const baseline = C.plan({});
assert.equal(baseline.pools, 1);
assert.equal(baseline.perPool, 20);
assert.equal(baseline.totalServers, 20);
assert.equal(baseline.usable, 97);
assert.equal(baseline.headroom, 77);
assert.equal(baseline.cpuTarget, 33, '16 cores x 2 + 1 spindle');
assert.equal(baseline.status, 'ok');
assert.equal(baseline.warnings.length, 0, 'the default plan has nothing to warn about');

// ---- The identities hold for every plan the catalog describes.
const plans = record.testCases
  .filter((testCase) => !testCase.expected.error)
  .map((testCase) => ({ label: testCase.name, result: C.plan(testCase.input) }));
for (const { label, result } of plans) {
  assert.equal(result.pools, result.databases * result.users, `${label}: pools are databases times users`);
  assert.equal(result.perPool, result.poolSize + result.reserveSize, `${label}: per pool size plus reserve`);
  assert.equal(result.serverPerInstance, result.pools * result.perPool, `${label}: per instance`);
  assert.equal(result.totalServers, result.instances * result.serverPerInstance, `${label}: total`);
  assert.equal(result.usable, result.maxConnections - result.superuserReserved, `${label}: usable`);
  assert.equal(result.headroom, result.usable - result.totalServers, `${label}: headroom`);
  assert.equal(result.cpuTarget, result.cores * 2 + result.spindles, `${label}: CPU target`);
  assert.equal(result.clientsTotal, result.instances * result.maxClientConn, `${label}: clients`);
  assert.equal(result.descriptors, result.maxClientConn + result.serverPerInstance, `${label}: descriptors`);
  assert.equal(result.servedClients, result.poolMode === 'session'
    ? Math.min(result.maxClientConn, result.serverPerInstance)
    : result.maxClientConn, `${label}: served clients`);
  const fitting = (result.largestPoolSize + 1 + result.reserveSize) * result.instances * result.pools;
  assert.ok(fitting > result.usable, `${label}: one more connection per pool would not fit`);
  const used = (result.largestPoolSize + result.reserveSize) * result.instances * result.pools;
  assert.ok(result.largestPoolSize === 0 || used <= result.usable,
    `${label}: the largest pool size fits, or none does`);
  if (result.headroom < 0) assert.equal(result.status, 'over', `${label}: overshoot is over`);
}

// ---- Status rules.
assert.equal(C.plan({ maxConnections: 100, superuserReserved: 3, poolSize: 20, cores: 16 }).status, 'ok', 'inside both budgets');
assert.equal(C.plan({ poolSize: 20, cores: 8 }).status, 'review', '20 servers on an 8-core target of 17 is a review');
assert.equal(C.plan({ maxConnections: 22, poolSize: 20 }).status, 'over', '19 usable against a 20-connection pool overshoots');
const session = C.plan({ databases: 1, poolSize: 5, maxClientConn: 200, poolMode: 'session' });
assert.equal(session.status, 'review', 'session pooling with more clients than servers is a review');
assert.equal(session.servedClients, 5, 'session pooling serves one client per server');
assert.ok(session.warnings.some((text) => /session pooling a client holds/.test(text)), 'session queueing is flagged');
assert.equal(C.plan({ databases: 1, poolSize: 5, maxClientConn: 200, poolMode: 'transaction' }).status, 'ok', 'transaction pooling serves the same clients');
assert.equal(C.plan({ poolMode: 'STATEMENT' }).poolMode, 'statement', 'the mode is case-insensitive');
assert.equal(C.plan({ poolMode: ' Session ' }).poolMode, 'session', 'the mode is trimmed');

// ---- Warnings name the number behind them.
const overshoot = C.plan({ maxConnections: 10, poolSize: 20 });
assert.ok(overshoot.warnings.some((text) => /20 server connections but only 7 are usable/.test(text)), 'the overshoot is spelled out');
assert.ok(C.plan({ cores: 8, poolSize: 20 }).warnings.some((text) => /CPU-based target of 17/.test(text)), 'the CPU target is named');
const reserve = C.plan({ reserveSize: 5 });
assert.ok(reserve.warnings.some((text) => /reserve_pool_timeout/.test(text)), 'the reserve is explained');
const fds = C.plan({ maxClientConn: 5000, poolSize: 50 });
assert.ok(fds.warnings.some((text) => /ulimit -n/.test(text)), 'the descriptor limit is named');
assert.ok(!C.plan({}).warnings.some((text) => /ulimit/.test(text)), 'a small pool needs no descriptor warning');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.plan({ maxConnections: 200, superuserReserved: 3, cores: 8, spindles: 2,
  instances: 2, databases: 3, users: 2, poolSize: 10, reserveSize: 2, maxClientConn: 400 });
assert.equal(numeric.pools, 6);
assert.equal(numeric.totalServers, 144);
assert.equal(numeric.usable, 197);
assert.equal(numeric.headroom, 53);
assert.equal(numeric.cpuTarget, 18);
assert.equal(numeric.status, 'review');
assert.equal(C.plan({ maxClientConn: '1', poolSize: '1' }).clientRatio, 1, 'a string ratio survives the parse');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['maxConnections', 'superuserReserved', 'cores', 'spindles', 'instances',
  'databases', 'users', 'poolSize', 'reserveSize', 'maxClientConn', 'poolMode']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
for (const mode of ['session', 'transaction', 'statement']) {
  assert.ok(html.includes(`value="${mode}"`), `pool mode ${mode} is offered`);
}
assert.ok(/<select id="poolMode">/.test(html), 'the pool mode is a select');
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
assert.equal((html.match(/<div class="tool-header">/g) || []).length, 1, 'one tool header');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so the page adds no back link');
