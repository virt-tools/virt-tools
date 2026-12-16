/* LLM VRAM estimator: weights, KV cache and overhead arithmetic, an independent
   per-layer oracle over swept architectures, precision and context, the refusals,
   the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'llm-vram-estimator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* llm-vram-core:start */';
const endMarker = '/* llm-vram-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn LlmVramCore;\n})')();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const BASE = {
  params: '8',
  weights: 'fp16',
  context: '8192',
  seqs: '1',
  layers: '32',
  'kv-heads': '8',
  'head-dim': '128',
  'kv-precision': 'fp16',
  overhead: '10',
  gpu: '80'
};

const run = (over) => JSON.parse(JSON.stringify(C.calculate(Object.assign({}, BASE, over))));
const failure = (over) => {
  try {
    C.calculate(Object.assign({}, BASE, over));
  } catch (error) {
    return error.message;
  }
  return null;
};
const close = (actual, expected, what) => {
  assert.ok(Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)),
    `${what}: ${actual} vs ${expected}`);
};

// ---------- The page's working example, worked by hand.
// 8e9 weights x 2 bytes = 16e9 bytes = 14.901161 GiB; the cache is
// 2 x 32 layers x 8 heads x 128 values x 2 bytes = 131,072 B per token,
// which is exactly 1 GiB at 8,192 tokens; 10% of 17.073 GiB is 1.590 GiB.
const example = run({});
close(example.weightsGib, 16000000000 / 1073741824, 'weights');
close(example.kvGib, 1, 'KV cache');
close(example.overheadGib, 17073741824 * 0.1 / 1073741824, 'overhead');
close(example.totalGib, 18781116006.4 / 1073741824, 'total');
close(example.totalGb, 18.7811160064, 'decimal GB');
assert.equal(example.kvBytesPerToken, 131072, 'cache per token');
assert.equal(example.gpus, 1, 'one card');
assert.equal(example.headline, '17.5 GiB', 'headline');
assert.equal(example.maxContext, 473711, 'max context');
assert.match(example.summary, /8 billion parameters in FP16\/BF16 at 8,192 tokens per sequence and 1 sequence needs 17\.5 GiB/);
assert.match(example.summary, /fits one 80 GiB GPU with 62\.5 GiB to spare/);

// ---------- An independent oracle: build the cache one layer at a time in
// bytes, convert with 2^30 rather than the page's constant, and never reuse
// any of the page's helper functions.
const GIB = Math.pow(2, 30);
const BITS = { fp32: 32, fp16: 16, fp8: 8, int8: 8, int4: 4 };
const CACHE = { fp16: 2, fp8: 1, int4: 0.5 };
function oracle(input) {
  const params = Number(input.params);
  const context = Number(input.context);
  const seqs = Number(input.seqs);
  const layers = Number(input.layers);
  const heads = Number(input['kv-heads']);
  const dim = Number(input['head-dim']);
  const overhead = Number(input.overhead);
  const gpu = Number(input.gpu);
  const weightBytes = params * 1000000000 * (BITS[input.weights] / 8);
  let layerBytes = 0;
  for (let layer = 0; layer < layers; layer += 1) {
    layerBytes += 2 * heads * dim * CACHE[input['kv-precision']];
  }
  const perToken = layerBytes;
  const kvBytes = perToken * context * seqs;
  const total = (weightBytes + kvBytes) * (1 + overhead / 100);
  const totalGib = total / GIB;
  const gpus = Math.max(1, Math.ceil(totalGib / gpu));
  const room = (gpu * GIB) / (1 + overhead / 100) - weightBytes;
  return {
    weightBytes,
    perToken,
    kvBytes,
    totalGib,
    gpus,
    maxContext: room > 0 ? Math.floor(room / (perToken * seqs)) : 0
  };
}

const weights = ['fp32', 'fp16', 'fp8', 'int8', 'int4'];
const caches = ['fp16', 'fp8', 'int4'];
const shapes = [
  { params: '0.5', layers: '24', 'kv-heads': '2', 'head-dim': '64' },
  { params: '7', layers: '32', 'kv-heads': '8', 'head-dim': '128' },
  { params: '13', layers: '40', 'kv-heads': '8', 'head-dim': '128' },
  { params: '70', layers: '80', 'kv-heads': '8', 'head-dim': '128' },
  { params: '405', layers: '126', 'kv-heads': '8', 'head-dim': '128' },
  { params: '1.5', layers: '28', 'kv-heads': '4', 'head-dim': '96' }
];
const contexts = ['128', '2048', '8192', '32768', '131072'];
const concurrencies = ['1', '8', '64'];
const cards = ['16', '24', '80', '141', '192'];
let swept = 0;
for (const shape of shapes) {
  for (const w of weights) {
    for (const k of caches) {
      for (const context of contexts) {
        const seqs = concurrencies[(swept + context.length) % concurrencies.length];
        const gpu = cards[swept % cards.length];
        const overhead = String((swept * 7) % 31);
        const input = Object.assign({}, BASE, shape, {
          weights: w, 'kv-precision': k, context, seqs, gpu, overhead
        });
        const page = C.calculate(input);
        const ref = oracle(input);
        close(page.weightsGib * GIB, ref.weightBytes, 'oracle weights');
        close(page.kvGib * GIB, ref.kvBytes, 'oracle KV');
        close(page.totalGib, ref.totalGib, 'oracle total');
        assert.equal(page.kvBytesPerToken, ref.perToken, 'oracle per-token cache');
        assert.equal(page.gpus, ref.gpus, 'oracle card count');
        assert.equal(page.maxContext, ref.maxContext, 'oracle max context');
        close(page.totalGb * 1000000000, ref.totalGib * GIB, 'decimal GB');
        swept += 1;
      }
    }
  }
}
assert.equal(swept, 6 * 5 * 3 * 5, 'every swept combination ran');

// ---------- Precision, cache and card choices move the result the way they should.
const full = run({ weights: 'fp32' });
const half = run({ weights: 'fp16' });
const quarter = run({ weights: 'int4' });
close(full.weightsGib, 2 * half.weightsGib, 'FP32 is twice FP16 weights');
close(half.weightsGib, 4 * quarter.weightsGib, 'FP16 is four times INT4 weights');
const cacheFp8 = run({ 'kv-precision': 'fp8' });
close(cacheFp8.kvGib, half.kvGib / 2, 'an FP8 cache halves the FP16 cache');
const cacheInt4 = run({ 'kv-precision': 'int4' });
close(cacheInt4.kvGib, half.kvGib / 4, 'an INT4 cache quarters the FP16 cache');
const eight = run({ seqs: '8' });
close(eight.kvGib, 8 * half.kvGib, 'concurrency multiplies the cache');
const noOverhead = run({ overhead: '0' });
close(noOverhead.totalGib, noOverhead.weightsGib + noOverhead.kvGib, 'zero overhead adds nothing');
const smallCard = run({ gpu: '16' });
assert.equal(smallCard.totalGib > 16, true);
assert.equal(smallCard.gpus, 2, 'a 17.5 GiB model needs two 16 GiB cards');
close(smallCard.perGpuGib, smallCard.totalGib / 2, 'per-card load divides the total');
const seventy = run({ params: '70', layers: '80', context: '32768', seqs: '4' });
assert.equal(seventy.gpus, 3, 'the 70B four-sequence case needs three cards');
assert.equal(seventy.maxContext, 0, 'weights alone exceed the card');
assert.equal(seventy.headline, '187 GiB', '70B headline');

// ---------- The ladder grows with the context and never shrinks it.
assert.deepEqual(C.ladderFor(8192), [2048, 4096, 8192, 16384, 32768, 65536, 131072]);
assert.deepEqual(C.ladderFor(131072), [2048, 4096, 8192, 16384, 32768, 65536, 131072]);
assert.deepEqual(C.ladderFor(200000), [2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144]);
const longContext = run({ context: '200000' });
assert.equal(longContext.sweep.length, 8, 'the ladder adds one row above 131,072 tokens');
assert.equal(longContext.sweep[7].context, 262144, 'the extra row is the next power of two');
assert.deepEqual(longContext.sweep.map((row) => row.context).slice(0, 3), [2048, 4096, 8192]);
assert.deepEqual(run({}).sweep.map((row) => row.context), [2048, 4096, 8192, 16384, 32768, 65536, 131072]);
for (const row of run({}).sweep) {
  close(row.kvGib, row.context * 131072 / GIB, `sweep KV at ${row.context}`);
  close(row.totalGib, (16000000000 + row.context * 131072) * 1.1 / GIB, `sweep total at ${row.context}`);
  assert.equal(row.gpus, Math.max(1, Math.ceil(row.totalGib / 80)), `sweep cards at ${row.context}`);
}

// ---------- Advisories fire where the prose says they do.
const cacheHeavy = run({ context: '131072', seqs: '32', weights: 'int4', 'kv-precision': 'fp8' });
assert.ok(cacheHeavy.advisories.some((line) => line.includes('is larger than the weights')), 'cache-heavy advisory');
assert.ok(cacheHeavy.advisories.some((line) => line.includes('quantizing it is the next saving')), 'cache-vs-weight precision advisory');
assert.ok(cacheHeavy.advisories.some((line) => line.includes('multiply the cache by 32')), 'concurrency advisory');
assert.ok(run({ overhead: '2' }).advisories.some((line) => line.includes('under 5 percent')), 'thin overhead advisory');
assert.ok(run({ context: '256' }).advisories.some((line) => line.includes('short for most chat')), 'short context advisory');
assert.ok(run({ weights: 'fp16' }).advisories.some((line) => line.includes('Grouped-query attention')), 'GQA advisory');
assert.ok(run({ params: '405', layers: '126' }).advisories.some((line) => line.includes('Above 100 billion parameters')), 'large model advisory');
assert.ok(!run({ 'kv-heads': '32', layers: '32' }).advisories.some((line) => line.includes('Grouped-query attention')), 'the GQA advisory needs fewer heads than layers');
assert.ok(!run({ overhead: '10' }).advisories.some((line) => line.includes('under 5 percent')), 'no thin-overhead advisory at 10%');

// ---------- Refusals name the input and the range.
const refusals = [
  [{ params: '' }, 'Enter the model size.'],
  [{ params: 'eight' }, 'The model size must be a number, in billions of parameters.'],
  [{ params: '-8' }, 'The model size must be between 0.05 and 10000 billion parameters.'],
  [{ params: '0.01' }, 'The model size must be between 0.05 and 10000 billion parameters.'],
  [{ params: '50000' }, 'The model size must be between 0.05 and 10000 billion parameters.'],
  [{ weights: 'q4' }, 'Choose a weight precision from the list.'],
  [{ context: '' }, 'Enter the context.'],
  [{ context: '8k' }, 'The context must be a whole number.'],
  [{ context: '2048.5' }, 'The context must be a whole number.'],
  [{ context: '64' }, 'The context must be between 128 and 2097152 tokens.'],
  [{ context: '4194304' }, 'The context must be between 128 and 2097152 tokens.'],
  [{ seqs: '' }, 'Enter the concurrent sequences.'],
  [{ seqs: '0' }, 'The concurrent sequences must be between 1 and 4096 sequences.'],
  [{ seqs: '2.5' }, 'The concurrent sequences must be a whole number.'],
  [{ layers: '' }, 'Enter the transformer layers.'],
  [{ layers: '0' }, 'The transformer layers must be between 1 and 512 layers.'],
  [{ 'kv-heads': '0' }, 'The key/value heads must be between 1 and 512 heads.'],
  [{ 'kv-heads': '513' }, 'The key/value heads must be between 1 and 512 heads.'],
  [{ 'head-dim': '4' }, 'The head dimension must be between 8 and 1024 values.'],
  [{ 'head-dim': '2048' }, 'The head dimension must be between 8 and 1024 values.'],
  [{ 'kv-precision': 'fp32' }, 'Choose a KV cache precision from the list.'],
  [{ overhead: '' }, 'Enter the runtime overhead.'],
  [{ overhead: '-5' }, 'The runtime overhead must be between 0 and 100 percent.'],
  [{ overhead: '150' }, 'The runtime overhead must be between 0 and 100 percent.'],
  [{ gpu: '32' }, 'Choose a GPU memory size from the list.'],
  [{ gpu: '8' }, 'Choose a GPU memory size from the list.'],
  [{ gpu: '' }, 'Choose a GPU memory size from the list.']
];
for (const [over, message] of refusals) {
  assert.equal(failure(over), message, JSON.stringify(over));
}

// ---------- Formatting helpers.
assert.equal(C.formatGib(17.491277), '17.5');
assert.equal(C.formatGib(187.4237), '187');
assert.equal(C.formatGib(0.5), '0.5');
assert.equal(C.formatGib(0), '0');
assert.equal(C.formatGb(18.781116), '18.8');
assert.equal(C.formatPerToken(131072), '128 KiB');
assert.equal(C.formatPerToken(32768), '32 KiB');
assert.equal(C.formatPerToken(512), '512 B');
assert.equal(C.formatPerToken(3145728), '3 MiB');
assert.equal(C.formatCount(2097152), '2,097,152');
assert.equal(C.formatTokens(473711), '473.7k');
assert.equal(C.formatTokens(6192245), '6.2M');

// ---------- Every catalog case replays with its published expectation.
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    validation += 1;
    continue;
  }
  const result = C.calculate(Object.assign({}, testCase.input));
  for (const [key, value] of Object.entries(testCase.expected)) {
    if (typeof value === 'number') {
      close(result[key], value, `${testCase.name} / ${key}`);
    } else {
      assert.equal(result[key], value, `${testCase.name} / ${key}`);
    }
  }
  close(result.weightsGib + result.kvGib + result.overheadGib, result.totalGib, `${testCase.name} / parts add up`);
  assert.ok(result.sweep.length >= 7, `${testCase.name} / sweep rows`);
  if (testCase.kind === 'golden') golden += 1;
  else boundary += 1;
}
assert.equal(golden, 6, 'golden cases');
assert.equal(boundary, 6, 'boundary cases');
assert.equal(validation, 19, 'validation cases');
assert.equal(record.testCases.length, 31, 'catalog case count');

// ---------- The catalog record itself.
assert.equal(record.name, 'LLM VRAM Estimator');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.description.length > 80, 'description explains the tool');
assert.ok(record.method.includes('2 x layers'), 'the method states the cache formula');
assert.deepEqual(record.sources, [], 'no citation is claimed for derived arithmetic');
assert.ok(record.tags.includes('gpu-memory') && record.tags.includes('kv-cache'), 'tags');
assert.ok(record.aliases.includes('VRAM Calculator'), 'aliases');

// ---------- The page contract.
assert.match(html, /<h1>LLM VRAM Estimator<\/h1>/);
assert.ok(html.includes('novalidate'), 'the form is novalidate');
for (const id of ['params', 'weights', 'context', 'seqs', 'layers', 'kv-heads', 'head-dim', 'kv-precision', 'overhead', 'gpu']) {
  assert.ok(new RegExp(`<label[^>]*for="${id}"`).test(html), `${id} is labelled`);
}
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(html.includes('role="alert"'), 'the error line is an alert');
assert.ok(!/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(html), 'no off-site URLs in the page');
assert.ok(/<th scope="col">Cards<\/th>/.test(html), 'the sweep table names the card count');
assert.ok(html.includes('attr(data-label)') && /dataset\.label = label/.test(html), 'the stacked table carries its data labels');

// Growth pins for this cycle.
assert.equal(catalog.tools.length, 3010, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2748, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 78, 'IT & Networking count');

console.log(`${slug}: ${swept} oracle sweeps, ${record.testCases.length} catalog cases, refusals and page contract ok`);
