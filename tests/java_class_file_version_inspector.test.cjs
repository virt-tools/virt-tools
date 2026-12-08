/* Java class file versions: the JVMS 4.1 header layout, the release-to-major
   mapping, the preview minor version and the runtime ceiling checked against an
   independently written model, the catalogue replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'java-class-file-version-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* javaclass-core:start */';
const endMarker = '/* javaclass-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const C = vm.runInThisContext('(function(){\n' + core + '\nreturn JavaClassCore;\n})', { filename: 'javaclass-core.js' })();

// ---- Independent model. Releases are numbered one up from 45, the runtime
// ceiling is release + 44, and the preview rules follow JVMS 4.1: only a minor
// version of 65535 at major 56 or above marks a preview class file, and such a
// file loads on its own release alone.
const nameOf = (release) => (release <= 4 ? '1.' + release : String(release));

const model = (major, minor, runtime, mode) => {
  const inRange = major >= 45 && major <= 70;
  const release = inRange ? major - 44 : null;
  const ceiling = runtime + 44;
  const isPreview = inRange && major >= 56 && minor === 65535;
  const version = String(major) + '.' + String(minor);
  let status;
  let big;
  let sub;
  if (!inRange) {
    status = 'unknown-major';
    big = 'Newer than Java 26';
    sub = 'Major version ' + version + ' is past the 45.0 to 70.0 range of the Java SE 26 specification, ' +
      'so it was built for a later platform than this page models.';
  } else if (isPreview && release === runtime) {
    status = 'preview-ok';
    big = 'Runs with preview enabled';
    sub = 'Version ' + version + ' is a preview class file for Java ' + nameOf(release) + '; it loads only ' +
      'on that release with preview features enabled, so compile and run with --enable-preview.';
  } else if (isPreview && release < runtime) {
    status = 'preview-stale';
    big = 'Preview class from Java ' + nameOf(release);
    sub = 'A preview class file may only be loaded by a JVM of the release it was built for, so Java ' +
      nameOf(runtime) + ' cannot load it even with preview enabled; recompile with --release ' + runtime + '.';
  } else if (isPreview) {
    status = 'preview-newer';
    big = 'Needs Java ' + nameOf(release) + ' preview';
    sub = 'Version ' + version + ' is a preview class file for Java ' + nameOf(release) + ', which is newer ' +
      'than Java ' + nameOf(runtime) + '; it needs that release with preview features enabled.';
  } else if (major > ceiling) {
    status = 'too-new';
    big = 'Needs Java ' + nameOf(release) + ' or newer';
    sub = 'Version ' + version + ' was built for Java ' + nameOf(release) + '; Java ' + nameOf(runtime) +
      ' accepts major versions up to ' + ceiling + ', so loading it raises UnsupportedClassVersionError ' +
      '(class file version ' + version + ', this runtime recognizes up to ' + ceiling + '.0).';
  } else {
    status = 'ok';
    big = 'Runs on Java ' + nameOf(runtime);
    sub = 'Version ' + version + ' was built for Java ' + nameOf(release) + ', and Java ' + nameOf(runtime) +
      ' accepts major versions up to ' + ceiling + ', so the class loads.';
  }

  const minimum = isPreview
    ? 'Java ' + nameOf(release) + ' with --enable-preview'
    : (inRange ? 'Java ' + nameOf(release) : 'a newer JDK');
  const rows = [
    ['Class file version', version],
    ['Built for', inRange ? 'Java ' + nameOf(release) : 'unknown'],
    ['Your runtime', 'Java ' + nameOf(runtime) + ' (major versions 45 to ' + ceiling + ')'],
    ['Minimum runtime', minimum],
    ['Preview features', isPreview ? 'yes, Java ' + nameOf(release) + ' preview' : (inRange ? 'no' : 'unknown')],
    ['Header', mode === 'header' ? 'minor ' + minor + ', major ' + major : 'not supplied'],
  ];
  return {
    status, big, sub, version, rows, minimum,
    release: inRange ? nameOf(release) : null,
    preview: isPreview,
  };
};

const run = (header, runtime) => C.calculate({ header, runtime });
const same = (result, expect, label) => {
  assert.equal(result.status, expect.status, label + ': status');
  assert.equal(result.big, expect.big, label + ': headline');
  assert.equal(result.sub, expect.sub, label + ': summary');
  assert.equal(result.version, expect.version, label + ': version');
  assert.equal(result.release, expect.release, label + ': release');
  assert.equal(result.minimum, expect.minimum, label + ': minimum');
  assert.equal(result.preview, expect.preview, label + ': preview');
  assert.deepEqual(Array.from(result.rows), expect.rows, label + ': rows');
};

// ---- Published anchors from JVMS 4.1 and the javac manual.
assert.equal(C.majorOf(1), 45, 'Java 1.1 is class file 45');
assert.equal(C.majorOf(8), 52, 'Java 8 is class file 52');
assert.equal(C.majorOf(11), 55, 'Java 11 is class file 55');
assert.equal(C.majorOf(17), 61, 'Java 17 is class file 61');
assert.equal(C.majorOf(21), 65, 'Java 21 is class file 65');
assert.equal(C.majorOf(25), 69, 'Java 25 is class file 69');
assert.equal(C.majorOf(26), 70, 'Java 26 is class file 70');
assert.equal(C.releaseName(1), '1.1');
assert.equal(C.releaseName(5), '5');

const sample = run('CA FE BA BE 00 00 00 41', '21');
assert.equal(sample.version, '65.0');
assert.equal(sample.big, 'Runs on Java 21');
assert.equal(sample.status, 'ok');

// The preview boundary: 69.65535 is a Java 25 preview class, not loadable on 26.
const stale = run('69.65535', '26');
assert.equal(stale.status, 'preview-stale');
assert.equal(stale.preview, true);
assert.ok(/Java 25/.test(stale.big));
assert.ok(stale.warning && /preview/i.test(stale.warning), 'the stale preview carries a warning');

// Below 56 a 65535 minor version is historical, not a preview marker.
const historical = run('45.65535', '21');
assert.equal(historical.preview, false);
assert.equal(historical.status, 'ok');

// A minor version other than 0 and 65535 is illegal from 56 upward.
assert.throws(() => run('56.1', '21'), /minor version must be 0 or 65535/);

// The header is read big endian, so it needs all eight bytes before the major
// version can be read out of bytes seven and eight.
assert.throws(() => run('CAFEBABE0041', '21'), /at least eight bytes/);

// ---- Exhaustive sweep against the model.
assert.throws(() => run('44', '21'), /from 45 to 70/, 'a major version below 45 is refused');
let checked = 0;
let previews = 0;
for (let major = 45; major <= 75; major += 1) {
  for (const minor of [0, 3, 65535]) {
    if (major >= 56 && minor === 3) {
      assert.throws(() => run(String(major) + '.' + minor, '21'), /must be 0 or 65535/,
        'illegal minor at ' + major + '.3');
      continue;
    }
    for (let runtime = 1; runtime <= 26; runtime += 1) {
      const result = run(String(major) + '.' + minor, String(runtime));
      const expect = model(major, minor, runtime, 'major');
      same(result, expect, major + '.' + minor + ' on Java ' + runtime);
      if (result.preview) previews += 1;
      checked += 1;
    }
  }
}
assert.ok(checked > 1800, 'the sweep ran: ' + checked);
assert.ok(previews > 200, 'the preview branch was reached: ' + previews);

// Header parsing: build bytes from random values and read them back.
let seed = 20261201;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
for (let i = 0; i < 600; i += 1) {
  const major = 45 + Math.floor(random() * 26);
  const preview = random() < 0.25 && major >= 56;
  const minor = preview ? 65535 : 0;
  const runtime = 1 + Math.floor(random() * 26);
  const bytes = [0xCA, 0xFE, 0xBA, 0xBE, minor >> 8, minor & 0xFF, major >> 8, major & 0xFF];
  const header = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(random() < 0.5 ? '' : ' ')
    .toUpperCase();
  const result = run(header, String(runtime));
  const expect = model(major, minor, runtime, 'header');
  same(result, expect, 'header sweep ' + i);
  assert.equal(result.mode, 'header', 'header mode ' + i);
}
// A release number is converted, never read as a major version.
for (let release = 1; release <= 26; release += 1) {
  const result = run(String(release), String(release));
  const expect = model(44 + release, 0, release, 'release');
  same(result, expect, 'release ' + release);
  assert.equal(result.mode, 'release');
}
// Bad magic is refused before anything else.
assert.throws(() => run('DE AD BE EF 00 00 00 41', '21'), /does not start with CAFEBABE/);

// ---- Catalogue record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Java Class File Version Inspector');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.icon, '\u2615');
assert.ok(record.description.length > 120 && record.description.length < 320, 'the description is a sentence or two');
assert.ok(record.method.length > 1500, 'method paragraph describes the behaviour');
for (const needle of ['CAFEBABE', '45', '70', '65535', 'UnsupportedClassVersionError', 'javac --release',
  'no storage, uploads or network']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.ok(record.guidance.length > 200 && record.guidance.length < 520, 'guidance stays a banner');
assert.ok(record.guidance.includes('plus 44'), 'guidance gives the rule');
assert.equal(record.sources.length, 3);
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
  assert.ok(source.title.length > 60, 'source title is specific');
}
for (const part of ['jvms/se26/html/jvms-4.html', 'jvms/se25/html/jvms-4.html', 'man/javac.html']) {
  assert.ok(record.sources.some((source) => source.url.includes(part)), 'the ' + part + ' page is cited');
}
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['developer', 'java', 'jvm', 'class-file', 'cafebabe']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
assert.equal(record.testCases.length, 25);
assert.equal(record.testCases.filter((test) => test.kind === 'estimate').length, 15);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 10);
assert.equal(new Set(record.testCases.map((test) => test.name)).size, record.testCases.length,
  'case names are unique');

// ---- Catalogue-wide uniqueness and the growth pins.
const keyOwners = new Map();
const tagOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
  for (const tag of tool.tags || []) {
    if (!tagOwners.has(tag)) tagOwners.set(tag, []);
    tagOwners.get(tag).push(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
for (const tag of ['java', 'jvm', 'class-file', 'cafebabe', 'runtime-diagnostics']) {
  assert.deepEqual(tagOwners.get(tag), [slug], 'the tag belongs to this tool alone: ' + tag);
}
assert.equal(catalog.tools.length, 2827, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2566, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 70, 'Developer count');

// ---- Replay every catalogue case.
let replayed = 0;
for (const testCase of record.testCases) {
  const { header, runtime } = testCase.input;
  if (testCase.kind === 'estimate') {
    const result = run(header, runtime);
    for (const [field, expected] of Object.entries(testCase.expected)) {
      if (field === 'preview') assert.equal(result.preview, expected, testCase.name + ' - preview');
      else assert.equal(result[field], expected, testCase.name + ' - ' + field);
    }
    const parsed = C.readInput(header);
    const expect = model(parsed.major, parsed.minor, Number(runtime), parsed.mode);
    same(result, expect, testCase.name + ' - model');
  } else if (testCase.kind === 'validation') {
    assert.throws(() => run(header, runtime), (error) => {
      assert.equal(error.message, testCase.expected.expectedError, testCase.name);
      assert.equal(error.field, testCase.expected.expectedField, testCase.name + ' - field');
      return true;
    }, testCase.name);
  } else {
    throw new Error('unknown case kind: ' + testCase.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// The example in the markup is the first catalogue case.
const first = record.testCases[0].input;
assert.ok(new RegExp('id="in-header"[^>]*value="' + first.header + '"').test(html), 'example prefills the header');
assert.ok(new RegExp('id="in-runtime"[^>]*value="' + first.runtime + '"').test(html), 'example prefills the runtime');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
assert.equal([...markupIds].length, new Set(markupIds).size, 'element ids are unique');
for (const id of ['in-header', 'in-runtime']) {
  assert.ok(new RegExp('<label[^>]*\\bfor="' + id + '"').test(html), 'control has an accessible name: ' + id);
}
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'the error line is an alert');
assert.ok(/aria-describedby="help"/.test(html), 'the inputs point at their help note');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/inputmode="numeric"/.test(html), 'the runtime entry opens the number pad on mobile');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('javaclass: ' + checked + ' model-checked versions, ' + replayed +
  ' catalog cases, the JVMS 4.1 anchors and the page contract pass');
