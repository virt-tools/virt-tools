/* Windows path inspector: the Win32 namespace rules of the Microsoft file
   naming and MAX_PATH pages, the UNC server/share split, component and
   reserved-name validation, the extended-length prefix, a generated sweep,
   the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'windows-path-inspector';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* winpath-core:start */';
const endMarker = '/* winpath-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WinPathCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.analyze(text));
const failure = (text) => {
  try { run(text); } catch (error) {
    assert.equal(error.constructor.name, 'Error', 'refusals use Error: ' + error.message);
    return error.message;
  }
  return null;
};

// ---- Published limits.
assert.equal(C.MAX_PATH, 259, 'MAX_PATH is 260 including the null');
assert.equal(C.EXTENDED_MAX, 32767, 'the extended total');
assert.equal(C.COMPONENT_MAX, 255, 'the usual component limit');

// ---- The default UNC path.
const sample = run('\\\\fileserver\\public\\reports\\2026\\q4.xlsx');
assert.equal(sample.kind, 'UNC path');
assert.equal(sample.server, 'fileserver');
assert.equal(sample.share, 'public');
assert.equal(sample.shareKind, 'normal');
assert.deepEqual(sample.segments, ['reports', '2026', 'q4.xlsx']);
assert.equal(sample.depth, 3);
assert.equal(sample.length, 40);
assert.equal(sample.limit, 259);
assert.equal(sample.withinLimit, true);
assert.equal(sample.normalized, '\\\\fileserver\\public\\reports\\2026\\q4.xlsx');
assert.deepEqual(sample.errors, []);
assert.deepEqual(sample.warnings, []);
assert.deepEqual(sample.notes, []);
assert.equal(sample.valid, true);
assert.equal(sample.headline, 'UNC share \\\\fileserver\\public');
assert.equal(sample.subline, '3 components after the share, 40 UTF-16 code units; within the 259-character limit');

// ---- Explorer's Copy as path quotes and the share root.
const quoted = run('"\\\\fileserver\\public\\reports\\2026\\q4.xlsx"');
assert.equal(quoted.server, 'fileserver');
assert.match(quoted.notes[0], /quotes from Copy as path/);
const rootShare = run('\\\\fileserver\\public\\');
assert.equal(rootShare.depth, 0);
assert.equal(rootShare.trailingSlash, true);
assert.equal(rootShare.normalized, '\\\\fileserver\\public\\');
assert.deepEqual(rootShare.warnings, []);

// ---- Hidden shares, forward slashes, repeated separators and dot segments.
const hidden = run('\\\\fileserver\\C$\\Windows\\System32');
assert.equal(hidden.shareKind, 'hidden');
assert.equal(hidden.headline, 'Hidden share \\\\fileserver\\C$');
assert.match(hidden.notes[0], /requires administrator rights|hidden from browse lists/);
const forward = run('//fileserver/public/reports');
assert.equal(forward.kind, 'UNC path');
assert.equal(forward.normalized, '\\\\fileserver\\public\\reports');
assert.match(forward.notes[0], /Forward slashes were converted/);
const repeated = run('\\\\fileserver\\public\\\\reports');
assert.deepEqual(repeated.segments, ['reports']);
assert.equal(repeated.normalized, '\\\\fileserver\\public\\reports');
assert.match(repeated.warnings[0], /Repeated separators/);
const dotted = run('\\\\fileserver\\public\\reports\\..\\archive');
assert.deepEqual(dotted.segments, ['reports', '..', 'archive']);
assert.equal(dotted.warnings.length, 1, 'the dot segment is reported once');
assert.match(dotted.warnings[0], /resolves those before the file system/);

// ---- The extended prefixes and the other path kinds.
const extended = run('\\\\?\\UNC\\fileserver\\public\\reports\\2026\\q4.xlsx');
assert.equal(extended.kind, 'Extended UNC path');
assert.equal(extended.extended, true);
assert.equal(extended.limit, 32767);
assert.equal(extended.length, 46);
assert.equal(extended.withinLimit, true);
assert.deepEqual(extended.errors, []);
assert.match(extended.notes[0], /32,767/);
const extendedDrive = run('\\\\?\\C:\\temp\\file.txt');
assert.equal(extendedDrive.kind, 'Extended drive path');
assert.equal(extendedDrive.drive, 'C');
assert.deepEqual(extendedDrive.segments, ['temp', 'file.txt']);
assert.equal(extendedDrive.depth, 2);
assert.equal(extendedDrive.length, 20);
assert.deepEqual(extendedDrive.warnings, []);
const drive = run('C:\\Users\\dev\\file.txt');
assert.equal(drive.kind, 'Drive path');
assert.equal(drive.drive, 'C');
assert.equal(drive.length, 21);
assert.equal(drive.headline, 'Drive C:\\');
const relativeDrive = run('C:temp\\file.txt');
assert.equal(relativeDrive.normalized, 'C:temp\\file.txt');
assert.match(relativeDrive.warnings[0], /drive-relative/);
assert.equal(relativeDrive.headline, 'Drive-relative path on C:');
const device = run('\\\\.\\PhysicalDrive0');
assert.equal(device.kind, 'Device path');
assert.match(device.notes[0], /addresses devices/);
assert.equal(run('\\Windows\\System32').kind, 'Rooted path');
assert.equal(run('folder\\file.txt').kind, 'Relative path');

// ---- Refused names and characters.
assert.equal(run('\\\\server\\share\\CON.txt').valid, false);
assert.match(run('\\\\server\\share\\CON.txt').errors[0], /reserved device name/);
assert.equal(run('\\\\server\\share\\NUL.tar.gz').valid, false);
assert.equal(run('\\\\server\\share\\COM1.log').valid, false);
assert.equal(run('\\\\server\\share\\LPT9').valid, false);
assert.equal(run('\\\\server\\share\\con .txt').valid, false);
for (const bad of ['a<b', 'a?b', 'a|b', 'a*b', 'a"b', 'a\tb']) {
  const result = run('\\\\server\\share\\' + bad);
  assert.equal(result.valid, false, 'refused: ' + JSON.stringify(bad));
  assert.match(result.errors[0], /reserved character/, 'reason: ' + JSON.stringify(bad));
}
assert.equal(run('\\\\server\\share\\file.txt:stream').valid, true);
assert.match(run('\\\\server\\share\\file.txt:stream').warnings[0], /alternate data stream/);
assert.equal(run('\\\\server\\share\\name.').valid, true);
assert.match(run('\\\\server\\share\\name.').warnings[0], /strips trailing spaces and periods/);
assert.equal(run('\\\\server\\share\\name ').valid, true);
assert.match(run('\\\\server\\share\\name ').warnings[0], /ends with a space/);

// ---- The MAX_PATH boundary and a 255-code-unit component.
const p259 = run('\\\\server\\share\\' + Array.from({ length: 11 }, () => 'a'.repeat(20)).join('\\') + '\\' + 'b'.repeat(13));
assert.equal(p259.length, 259);
assert.equal(p259.withinLimit, true);
assert.deepEqual(p259.warnings, []);
const p260 = run('\\\\server\\share\\' + Array.from({ length: 11 }, () => 'a'.repeat(20)).join('\\') + '\\' + 'b'.repeat(14));
assert.equal(p260.length, 260);
assert.equal(p260.withinLimit, false);
assert.match(p260.warnings[0], /limits it to 259/);
assert.equal(p260.suggested, '\\\\?\\UNC\\' + 'server\\share\\' + Array.from({ length: 11 }, () => 'a'.repeat(20)).join('\\') + '\\' + 'b'.repeat(14));
assert.equal(run('\\\\?\\UNC\\s\\s\\' + 'a'.repeat(255)).valid, true);
assert.equal(run('\\\\?\\UNC\\s\\s\\' + 'a'.repeat(256)).valid, false);
assert.match(run('\\\\?\\UNC\\s\\s\\' + 'a'.repeat(256)).errors[0], /allow 255/);
const longComponent = run('\\\\server\\share\\' + 'c'.repeat(256));
assert.equal(longComponent.suggested, null, 'no extended suggestion while the path is invalid');
assert.equal(longComponent.errors.length, 1);

// ---- Empty or incomplete paths.
assert.equal(failure(''),
  'Paste a path to inspect, such as \\\\server\\share\\folder\\file.txt.');
assert.equal(failure('   '),
  'Paste a path to inspect, such as \\\\server\\share\\folder\\file.txt.');
assert.equal(failure('""'),
  'Paste a path to inspect, such as \\\\server\\share\\folder\\file.txt.');
assert.equal(failure(42), 'Enter a path as text.');
const incomplete = run('\\\\server');
assert.equal(incomplete.share, null);
assert.equal(incomplete.normalized, null);
assert.match(incomplete.errors[0], /needs a server and a share/);
assert.equal(run('\\\\').valid, false);

// ---- An independent sweep: build paths, then demand the fields back.
let seed = 20261203;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const randomInt = (limit) => Math.floor(random() * limit);
const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789._-';
function component() {
  let text = 'abcdefghijklmnopqrstuvwxyz'[randomInt(26)];
  const size = randomInt(12);
  for (let index = 0; index < size; index += 1) text += alphabet[randomInt(alphabet.length)];
  text = text.replace(/[ .]+$/, '');
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(text)) text = 'x' + text;
  return text || 'x';
}
let swept = 0;
for (let iteration = 0; iteration < 400; iteration += 1) {
  const server = 'srv' + randomInt(1000);
  const share = 'share' + randomInt(1000);
  const count = randomInt(5);
  const segments = Array.from({ length: count }, component);
  const built = '\\\\' + server + '\\' + share + (count ? '\\' + segments.join('\\') : '');
  const suffix = random() < 0.2 ? '\\' : '';
  const text = built + suffix;
  const actual = run(text);
  assert.equal(actual.kind, 'UNC path', 'sweep kind ' + iteration);
  assert.equal(actual.server, server, 'sweep server ' + iteration);
  assert.equal(actual.share, share, 'sweep share ' + iteration);
  assert.deepEqual(actual.segments, segments, 'sweep segments ' + iteration);
  assert.equal(actual.depth, count, 'sweep depth ' + iteration);
  assert.equal(actual.length, text.length, 'sweep length ' + iteration);
  assert.equal(actual.normalized, text, 'sweep normalized ' + iteration);
  assert.equal(actual.trailingSlash, suffix === '\\', 'sweep trailing ' + iteration);
  assert.deepEqual(actual.errors, [], 'sweep errors ' + iteration);
  assert.deepEqual(actual.warnings, [], 'sweep warnings ' + iteration);
  assert.equal(actual.valid, true, 'sweep valid ' + iteration);
  assert.ok(actual.subline.includes(String(text.length)), 'sweep subline ' + iteration);
  swept += 1;
}
assert.equal(swept, 400);

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Windows Path Inspector');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-03T19:55:00Z');
assert.ok(record.method.includes('MAX_PATH'), 'method names the limit');
assert.ok(record.method.includes('32,767'), 'method names the extended limit');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 200 && record.guidance.length < 600, 'guidance is bounded');
assert.equal(record.sources.length, 2);
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 20, 'twenty golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 4, 'four validation cases');

const getPath = (value, dotted) => dotted.split('.').reduce((node, key) => node[key], value);
let checked = 0;
for (const testCase of record.testCases) {
  const input = testCase.input.path;
  if (testCase.kind === 'validation') {
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(input);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    assert.deepEqual(getPath(actual, key), expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// The new record's slug, name and aliases must not collide with any other record.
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
for (const tag of ['windows', 'unc', 'max-path', 'validation']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 2692, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2431, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 65, 'IT & Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/\$\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label[^>]+for="wp-path">/.test(html), 'the path field has a label');
assert.ok(/<textarea[^>]+id="wp-path"/.test(html), 'the path is a wrapping textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/<dl[^>]+id="wp-rows"/.test(html), 'the result is a definition list');
assert.ok(/aria-describedby="wp-hint"/.test(html), 'the field is described');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long paths wrap instead of clipping');
assert.ok(/@media \(max-width:430px\)/.test(html), 'the result rows stack on narrow screens');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(html.includes('MAX_PATH'), 'the page names the limit');
assert.ok(checked > 60, 'the catalog replays more than sixty field expectations');

console.log('windows-path-inspector: all checks passed (' + swept + ' sweep cases, ' + checked + ' catalog fields)');
