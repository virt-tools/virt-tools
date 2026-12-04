/* Regression checks for the superheterodyne image core, page contract and catalog cases. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'frontend/tools/superheterodyne-image-frequency-calculator/index.html'), 'utf8');
const start = html.indexOf('/* superhet-image-core:start */');
const end = html.indexOf('/* superhet-image-core:end */');
assert.ok(start > -1 && end > start, 'superheterodyne core markers missing');
const core = html.slice(start, end + '/* superhet-image-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = SuperhetImageCore;', sandbox);
const C = sandbox.module.exports;

// The core stays free of DOM access so it can be replayed head-less.
assert.doesNotMatch(core, /document\.|window\.|localStorage/, 'the core must not touch the DOM');
assert.equal(C.LIMITS.frequency[0], 0.1);
assert.equal(C.LIMITS.frequency[1], 40000);
assert.equal(C.LIMITS.ifFrequency[0], 0.01);
assert.equal(C.LIMITS.ifFrequency[1], 40000);

const run = (input) => C.build(input);
const rejected = (input, pattern) => assert.throws(() => run(input), pattern);

// The page sample: 100 MHz tuned RF, 10.7 MHz IF, high-side injection.
const sample = run({});
assert.equal(sample.rfFrequency, 100);
assert.equal(sample.ifFrequency, 10.7);
assert.equal(sample.injection, 'high');
assert.equal(sample.lo, 110.7);
assert.equal(sample.image, 121.4);
assert.equal(sample.separation, 21.4);
assert.equal(sample.attnRf, 0);
assert.equal(sample.attnImage, 55);
assert.equal(sample.rejection, 55);
assert.equal(sample.target, 60);
assert.equal(sample.shortfall, 5);
assert.equal(sample.meetsTarget, false);
assert.equal(sample.imageSide, 'above');

// Hand-checked pairs: the image is always 2 f_IF from the wanted signal and the
// low-side LO sits below the RF.
const low = run({ rf: '100', ifreq: '10.7', side: 'low' });
assert.equal(low.lo, 89.3);
assert.equal(low.image, 78.6);
assert.equal(low.imageSide, 'below');
const fm = run({ rf: '98.5', ifreq: '10.7', side: 'low', attnRf: '0.5', attnImage: '48', target: '45' });
assert.equal(fm.lo, 87.8);
assert.equal(fm.image, 77.1);
assert.equal(fm.rejection, 47.5);
assert.equal(fm.shortfall, 0);
assert.equal(fm.meetsTarget, true);
const ku = run({ rf: '12000', ifreq: '1000', side: 'low', attnRf: '2', attnImage: '70', target: '65' });
assert.equal(ku.lo, 11000);
assert.equal(ku.image, 10000);
assert.equal(ku.separation, 2000);
assert.equal(ku.rejection, 68);

// Decimal commas are accepted everywhere.
const comma = run({ rf: '145,5', ifreq: '10,695', side: 'high', attnRf: '0,5', attnImage: '60,5', target: '60' });
assert.equal(comma.lo, 156.195);
assert.equal(comma.image, 166.89);
assert.equal(comma.rejection, 60);

// A preselector that attenuates the wanted signal more than the image gives a
// negative rejection, and the shortfall counts from there.
const inverted = run({ rf: '433.92', ifreq: '10.7', side: 'low', attnRf: '20', attnImage: '12' });
assert.equal(inverted.image, 412.52);
assert.equal(inverted.rejection, -8);
assert.equal(inverted.shortfall, 68);

// The derived factors agree with their independent definitions.
const identities = [
  { rf: '145.5', ifreq: '10.695', side: 'high' },
  { rf: '2412', ifreq: '122.88', side: 'high' },
  { rf: '1575.42', ifreq: '157.5', side: 'low' },
  { rf: '2.4', ifreq: '0.01', side: 'low' }
];
for (const input of identities) {
  const r = run(input);
  const sign = r.injection === 'high' ? 1 : -1;
  assert.ok(Math.abs(r.lo - (r.rfFrequency + sign * r.ifFrequency)) < 1e-9, 'LO sits one IF from the RF');
  assert.ok(Math.abs(r.image - (r.rfFrequency + sign * r.separation)) < 1e-9, 'image sits 2 IF from the RF');
  assert.ok(Math.abs(r.image - (r.lo + sign * r.ifFrequency)) < 1e-9, 'image is one IF from the LO');
  assert.ok(Math.abs(r.separation - 2 * r.ifFrequency) < 1e-9, 'offset is twice the IF');
  assert.ok(Math.abs(r.rejection - (r.attnImage - r.attnRf)) < 1e-9, 'rejection is A_IM - A_RF');
  assert.equal(r.imageSide, sign === 1 ? 'above' : 'below');
  assert.equal(r.meetsTarget, r.rejection >= r.target);
}

// Boundaries: the smallest and largest accepted values, an image just above DC,
// the 200 dB ceiling and an IF just below the RF.
assert.equal(run({ rf: '0.1', ifreq: '0.01', side: 'high' }).lo, 0.11);
assert.equal(run({ rf: '0.1', ifreq: '0.01', side: 'high' }).image, 0.12);
assert.equal(run({ rf: '40000', ifreq: '1', side: 'high' }).image, 40002);
assert.equal(run({ rf: '100', ifreq: '49.99', side: 'low' }).image, 0.02);
const ceiling = run({ rf: '2400', ifreq: '100', side: 'low', attnRf: '0', attnImage: '200', target: '200' });
assert.equal(ceiling.rejection, 200);
assert.equal(ceiling.meetsTarget, true);
assert.equal(run({ rf: '100', ifreq: '99.99', side: 'high' }).lo, 199.99);
assert.equal(run({ rf: '100', ifreq: '99.99', side: 'high' }).image, 299.98);
const hairline = run({ rf: '915', ifreq: '10.7', side: 'high', attnRf: '12.34', attnImage: '12.35', target: '0.01' });
assert.equal(hairline.rejection, 0.01);
assert.equal(hairline.meetsTarget, true);

// A higher IF always pushes the image further from the wanted signal.
let previous = 0;
for (const ifreq of ['1', '2.5', '10.7', '45', '122.88']) {
  const r = run({ rf: '2400', ifreq, side: 'low' });
  assert.ok(r.separation > previous, 'separation grows with the IF');
  previous = r.separation;
}

// Refusals carry the messages the page shows.
rejected({ rf: '' }, /^Error: RF frequency is required\.$/);
rejected({ rf: 'abc' }, /^Error: RF frequency must be a number between 0\.1 and 40000 MHz\.$/);
rejected({ rf: '0.05' }, /^Error: RF frequency must be between 0\.1 and 40000 MHz\.$/);
rejected({ rf: '40000.1' }, /^Error: RF frequency must be between 0\.1 and 40000 MHz\.$/);
rejected({ ifreq: '' }, /^Error: IF frequency is required\.$/);
rejected({ ifreq: '10.7.5' }, /^Error: IF frequency must be a number between 0\.01 and 40000 MHz\.$/);
rejected({ ifreq: '0' }, /^Error: IF frequency must be between 0\.01 and 40000 MHz\.$/);
rejected({ ifreq: '100' }, /^Error: The IF must be below the RF frequency, so the mixer down-converts\.$/);
rejected({ ifreq: '120' }, /^Error: The IF must be below the RF frequency, so the mixer down-converts\.$/);
rejected({ attnRf: '' }, /^Error: Wanted-signal attenuation is required\.$/);
rejected({ attnRf: '-0.1' }, /^Error: Wanted-signal attenuation must be between 0 and 200 dB\.$/);
rejected({ attnImage: '200.5' }, /^Error: Image attenuation must be between 0 and 200 dB\.$/);
rejected({ target: '' }, /^Error: Target image rejection is required\.$/);
rejected({ target: '250' }, /^Error: Target image rejection must be between 0 and 200 dB\.$/);
rejected({ rf: '100', ifreq: '50', side: 'low' }, /^Error: Low-side injection places the image at or below 0 MHz/);
rejected({ side: 'middle' }, /^Error: Injection must be high-side or low-side\.$/);
rejected({ rf: '1e1' }, /^Error: RF frequency must be a number between 0\.1 and 40000 MHz\.$/);

// Independent model: choose whole-Hz frequencies, derive the LO and image in
// integer hertz and compare with the page's MHz output.
let seed = 20261130;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const toMhz = (hz) => (hz / 1e6).toFixed(6);
let compared = 0;
for (let i = 0; i < 300; i += 1) {
  const rfHz = 100000 + Math.floor(rand() * 39900000000);
  const side = rand() < 0.5 ? 'high' : 'low';
  const ceilingHz = side === 'low' ? Math.floor(rfHz * 0.49) : Math.floor(rfHz * 0.99);
  const ifHz = 10000 + Math.floor(rand() * (ceilingHz - 20000));
  const result = C.build({ rf: toMhz(rfHz), ifreq: toMhz(ifHz), side });
  const sign = side === 'high' ? 1 : -1;
  const loHz = rfHz + sign * ifHz;
  const imageHz = rfHz + sign * 2 * ifHz;
  assert.ok(Math.abs(result.lo * 1e6 - loHz) < 1e-3, `LO at ${rfHz}/${ifHz}/${side}`);
  assert.ok(Math.abs(result.image * 1e6 - imageHz) < 1e-3, `image at ${rfHz}/${ifHz}/${side}`);
  assert.ok(Math.abs(result.separation * 1e6 - 2 * ifHz) < 1e-3, `separation at ${rfHz}/${ifHz}/${side}`);
  assert.equal(result.imageSide, sign === 1 ? 'above' : 'below');
  assert.equal(result.rejection, 55);
  compared += 1;
}
assert.ok(compared > 250, 'enough random configurations survived the low-side constraint');

// Page contract: shared shell, labelled controls, live region, no inline
// handlers, no off-site requests and no duplicate ids.
assert.match(html, /<html lang="en">/);
assert.match(html, /name="viewport"/);
assert.match(html, /href="\/assets\/style\.css"/);
assert.match(html, /src="\/assets\/app\.js"/);
assert.match(html, /<div id="site-header"><\/div>/);
assert.match(html, /<main>/);
assert.match(html, /<h1>Superheterodyne Image Frequency Calculator<\/h1>/);
assert.match(html, /aria-live="polite"/);
assert.match(html, /class="note" id="note"/);
assert.match(html, /@media \(max-width: 640px\)/);
assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
assert.doesNotMatch(html, /https?:\/\//);
assert.doesNotMatch(html, /\beval\(|new Function\(/);
for (const id of ['in-rf', 'in-if', 'in-attn-rf', 'in-attn-image', 'in-target']) {
  assert.match(html, new RegExp(`<label for="${id}">`), `${id} label`);
  assert.match(html, new RegExp(`id="${id}"`), `${id} control`);
}
assert.match(html, /name="side" value="high" checked/, 'high-side injection is the default');
assert.match(html, /name="side" value="low"/, 'low-side injection is offered');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids in the page');

// Catalog record, totals and every stored case.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.length, 2702, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2441, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs, 'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === 'superheterodyne-image-frequency-calculator');
assert.ok(record, 'catalog record');
assert.equal(record.name, 'Superheterodyne Image Frequency Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.legacyCategory, null);
assert.ok(record.tags.includes('communications-engineering'));
assert.ok(record.tags.includes('estimation-calculation'));
assert.ok(record.tags.includes('image-frequency'));
assert.ok(record.method.length > 800);
assert.ok(record.guidance.length < 500);
assert.equal(record.testCases.length, 31);
assert.equal(record.sources.length, 2);
for (const source of record.sources) {
  assert.ok(source.title.length > 30, 'source titles name the document and the part used');
  assert.match(source.url, /^https:\/\//);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 65, 'Communications Engineering count');
assert.ok(fs.existsSync(path.join(root, 'frontend/tools', record.slug, 'index.html')));
assert.ok(fs.existsSync(path.join(root, 'frontend/assets/tool-meta', record.slug + '.json')));

// No other record claims this slug, name or alias.
const names = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const value of [tool.slug, tool.name, ...(tool.aliases || [])]) {
    names.set(String(value).toLowerCase(), tool.slug);
  }
}
for (const value of [record.slug, record.name, ...record.aliases]) {
  assert.equal(names.get(String(value).toLowerCase()), undefined, `duplicate name or alias: ${value}`);
}
// The tags stay specific enough not to shadow an existing record.
const tagOwners = new Map();
for (const tool of catalog.tools) {
  if (tool.slug === record.slug) continue;
  for (const tag of tool.tags || []) tagOwners.set(tag, (tagOwners.get(tag) || []).concat(tool.slug));
}
for (const tag of ['superheterodyne', 'image-frequency', 'image-rejection', 'local-oscillator', 'preselector', 'if-frequency', 'receiver-planning']) {
  assert.equal(tagOwners.get(tag), undefined, `tag already claimed: ${tag}`);
}

const kindCounts = record.testCases.reduce((acc, testCase) => {
  acc[testCase.kind] = (acc[testCase.kind] || 0) + 1;
  return acc;
}, {});
assert.ok(kindCounts.golden >= 10, 'golden cases');
assert.ok(kindCounts.boundary >= 5, 'boundary cases');
assert.ok(kindCounts.validation >= 10, 'validation cases');

const fields = ['rfFrequency', 'ifFrequency', 'injection', 'lo', 'image', 'separation', 'attnRf',
  'attnImage', 'rejection', 'target', 'shortfall', 'meetsTarget', 'imageSide'];
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.throws(() => run(testCase.input), (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    });
    continue;
  }
  const result = run(testCase.input);
  for (const field of fields) {
    assert.equal(result[field], testCase.expected[field], `${testCase.name}: ${field}`);
  }
}

console.log('superheterodyne image frequency checks passed');
