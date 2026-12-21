/* Regression checks for the Elasticsearch Shard Planner: catalog cases, the
   shard-count identities, the guideline band, the refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'elasticsearch-shard-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* elastic-shard-core:start */');
const end = html.indexOf('/* elastic-shard-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + '/* elastic-shard-core:end */'.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = ElasticShardCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Elasticsearch Shard Planner');
assert.equal(record.category, 'IT & Networking', 'category');
assert.equal(record.subcategory, 'Storage', 'subcategory');
assert.equal(record.risk, 'low', 'risk');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(new Set(record.tags).size, record.tags.length, 'duplicate tags');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'duplicate aliases');
assert.ok(record.method.length > 1500, 'method documents the model and its limits');
for (const phrase of ['10 GB and 50 GB', '200 million', 'cluster.max_shards_per_node',
  'non-frozen data nodes', 'disk footprint', 'rounded up', 'does not size heap']) {
  assert.ok(record.method.includes(phrase), 'method names ' + phrase);
}
assert.ok(!/bearer|feedback/i.test(JSON.stringify(record)), 'no feedback identifiers');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\/www\.elastic\.co\/guide\/en\/elasticsearch\/reference\/current\//.test(source.url)),
  'sources are the fetched Elastic pages');
assert.ok(record.sources.some((source) => /Size your Elasticsearch shards/.test(source.title)), 'the sizing guide is cited');
assert.ok(record.sources.some((source) => /cluster shard limits/.test(source.title)), 'the shard limit setting is cited');
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 13);
assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 13);

// ---- Uniqueness: one record, one page, and nothing else claims the same capability.
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1);
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1);
const rivals = catalog.tools.filter((tool) => /elastic\s*search/i.test(
  [tool.slug, tool.name, tool.description, (tool.tags || []).join(' '), (tool.aliases || []).join(' ')].join(' ')));
assert.deepEqual(rivals.map((tool) => tool.slug), [slug], 'only the new record plans Elasticsearch shards');

// ---- Catalog totals and the IT & Networking count.
assert.equal(catalog.tools.length, 3138, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2876, 'public tools');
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
  assert.equal(result.primaryShards, want.primaryShards, `${label}: primary shards`);
  assert.equal(result.copiesPerPrimary, want.copiesPerPrimary, `${label}: copies per primary`);
  assert.equal(result.totalShards, want.totalShards, `${label}: total shards`);
  close(result.diskGb, want.diskGb, `${label}: disk`);
  close(result.shardGb, want.shardGb, `${label}: shard size`);
  assert.equal(result.docsPerShard, want.docsPerShard, `${label}: documents per shard`);
  close(result.shardsPerNode, want.shardsPerNode, `${label}: shards per node`);
  assert.equal(result.nodeLimit, want.nodeLimit, `${label}: node limit`);
  assert.equal(result.headroom, want.headroom, `${label}: headroom`);
  assert.equal(result.minPrimaries, want.minPrimaries, `${label}: band minimum`);
  assert.equal(result.maxPrimaries, want.maxPrimaries, `${label}: band maximum`);
  assert.equal(result.status, want.status, `${label}: status`);
  assert.equal(result.totalShards, result.primaryShards * result.copiesPerPrimary,
    `${label}: shard count is primaries times copies`);
  assert.equal(result.headroom, result.nodeLimit - result.totalShards,
    `${label}: headroom is the limit minus the shards`);
}

// ---- Defaults are the page's own starting point.
const baseline = C.plan({});
assert.equal(baseline.sizeGb, 500);
assert.equal(baseline.targetGb, 30);
assert.equal(baseline.replicas, 1);
assert.equal(baseline.nodes, 3);
assert.equal(baseline.maxShards, 1000);
assert.equal(baseline.docsPerShard, null);
assert.equal(baseline.primaryShards, 17, 'ceil(500 / 30)');
assert.equal(baseline.copiesPerPrimary, 2);
assert.equal(baseline.totalShards, 34);
assert.equal(baseline.diskGb, 1000);
assert.equal(baseline.shardGb, 29.41);
assert.equal(baseline.shardsPerNode, 11.33);
assert.equal(baseline.minPrimaries, 10, 'ceil(500 / 50)');
assert.equal(baseline.maxPrimaries, 50, 'ceil(500 / 10)');
assert.equal(baseline.status, 'ok');
assert.equal(baseline.warnings.length, 0, 'the default plan has nothing to warn about');

// ---- The identities scale with size, target, replicas and nodes.
assert.equal(C.plan({ size: '1000' }).primaryShards, 34, 'doubling the data doubles the primaries');
assert.equal(C.plan({ target: '15' }).primaryShards, 34, 'halving the target doubles the primaries');
assert.equal(C.plan({ replicas: '2' }).totalShards, 51, 'two replicas triple the shards');
assert.equal(C.plan({ replicas: '0' }).totalShards, 17, 'no replicas leaves the primaries');
assert.equal(C.plan({ nodes: '6' }).nodeLimit, 6000, 'the limit scales with the nodes');
assert.equal(C.plan({ maxShards: '500' }).nodeLimit, 1500, 'the limit scales with the per-node setting');
const exact = C.plan({ size: '300', target: '30' });
assert.equal(exact.primaryShards, 10, 'an exact multiple does not round up an extra shard');
assert.equal(exact.shardGb, 30, 'an exact split holds the target size');

// ---- Guideline warnings and the band.
const below = C.plan({ target: '5' });
assert.ok(below.warnings.some((text) => /below the 10 GB lower guideline/.test(text)), 'small shards are flagged');
assert.equal(below.status, 'review');
const above = C.plan({ target: '100' });
assert.ok(above.warnings.some((text) => /above the 50 GB upper guideline/.test(text)), 'large shards are flagged');
assert.equal(above.status, 'review');
const docs = C.plan({ size: '1000', target: '50', docs: '50000000000' });
assert.equal(docs.docsPerShard, 2500000000);
assert.ok(docs.warnings.some((text) => /200 million document guideline/.test(text)), 'the document ceiling is enforced');
assert.ok(!C.plan({ docs: '1000000' }).warnings.some((text) => /200 million/.test(text)), 'a small document count is fine');
assert.ok(C.plan({ replicas: '0' }).warnings.some((text) => /No replica copies/.test(text)), 'no replicas is flagged');
assert.ok(C.plan({ size: '30', target: '50' }).warnings.some((text) => /some nodes hold no copy/.test(text)),
  'more nodes than shards is flagged');
const over = C.plan({ size: '10000', target: '10', nodes: '1' });
assert.equal(over.status, 'over');
assert.equal(over.headroom, -1000);
assert.ok(over.warnings.some((text) => /cluster limit is 1,000/.test(text)), 'the shard limit is named');

// ---- Numeric inputs are accepted exactly like strings.
const numeric = C.plan({ size: 1000, target: 20, replicas: 2, nodes: 5, maxShards: 500, docs: 500000000 });
assert.equal(numeric.primaryShards, 50);
assert.equal(numeric.totalShards, 150);
assert.equal(numeric.shardsPerNode, 30);
assert.equal(numeric.docsPerShard, 10000000);
assert.equal(numeric.status, 'ok');
assert.equal(C.plan({ size: '0.5', target: '10' }).shardGb, 0.5, 'a fractional size survives the parse');

// ---- Page contract: one h1, labelled controls, a live result and no remote assets.
assert.equal((html.match(/<h1>/g) || []).length, 1, 'one h1');
for (const id of ['size', 'docs', 'target', 'replicas', 'nodes', 'maxShards']) {
  assert.ok(html.includes(`id="${id}"`), `input ${id} exists`);
  assert.ok(new RegExp(`<label for="${id}">`).test(html), `label for ${id}`);
}
assert.ok(/id="summary"[^>]*aria-live="polite"/.test(html), 'the summary is announced');
assert.ok(/id="error" role="alert"/.test(html), 'the error is an alert');
assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px touch target');
assert.ok(!/https?:\/\//.test(html), 'no remote assets or links in the page');
assert.ok(html.includes('<script src="/assets/app.js"></script>'), 'the shared shell loads');
assert.ok(!/onclick=/.test(html), 'no inline event handlers');
