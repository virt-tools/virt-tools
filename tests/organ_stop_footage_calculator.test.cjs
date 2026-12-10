/* Organ stop footage: the harmonic-series reference fixture (generated from the
   definitions in the cited organ literature, not from the page), the published
   sizes of the pure intervals in cents, the identities that follow from
   8/footage, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'organ-stop-footage-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* organstop-core:start */';
const endMarker = '/* organstop-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = OrganStopCore;', sandbox);
const C = sandbox.module.exports;

const near = (actual, expected, label, relative) => {
  const rel = relative === undefined ? 1e-9 : relative;
  assert.ok(Number.isFinite(actual), label + ': ' + actual + ' is not a finite number');
  assert.ok(Math.abs(actual - expected) <= rel * Math.max(1, Math.abs(expected)),
    label + ': ' + actual + ' is not within ' + rel + ' of ' + expected);
};
const failure = (input) => {
  try { C.analyze(input); } catch (error) { return error.message; }
  return null;
};
const base = { footage: '8/3', note: 'C', octave: '4', a4: '440' };

// ---- Constants the page turns on.
assert.equal(C.NOTE_NAMES.length, 12);
assert.equal(C.NOTE_NAMES.slice(0, 4).join(','), 'C,C#,D,D#');
assert.equal(C.LIMITS.footage[0], 0.25);
assert.equal(C.LIMITS.footage[1], 64);
assert.equal(C.LIMITS.octave[0], 0);
assert.equal(C.LIMITS.octave[1], 8);
assert.equal(C.LIMITS.a4[0], 380);
assert.equal(C.LIMITS.a4[1], 470);
assert.equal(C.LIMITS.frequency[0], 8);
assert.equal(C.LIMITS.frequency[1], 20000);

// ---- Interval names, including the compound ones the organ literature uses.
assert.equal(C.intervalName(0), 'unison');
assert.equal(C.intervalName(7), 'perfect fifth');
assert.equal(C.intervalName(12), 'octave');
assert.equal(C.intervalName(16), 'major tenth');
assert.equal(C.intervalName(19), 'perfect twelfth');
assert.equal(C.intervalName(24), 'double octave');
assert.equal(C.intervalName(28), 'major seventeenth');
assert.equal(C.intervalName(31), 'perfect nineteenth');
assert.equal(C.intervalName(34), 'minor twenty-first');
assert.equal(C.intervalName(36), 'triple octave');
assert.equal(C.intervalName(48), 'quadruple octave');
assert.equal(C.intervalName(60), 'quintuple octave');
assert.equal(C.intervalName(-12), 'octave');
assert.equal(C.intervalName(-5), 'perfect fourth');

// ---- The default: a 2 2/3 ft Nazard on middle C.
const r = C.analyze(base);
near(r.footage, 8 / 3, 'footage in feet');
near(r.ratio, 3, 'the twelfth is three times the unison');
near(r.cents, 1901.955000865387, 'a pure twelfth is 1901.955 cents', 1e-12);
assert.equal(r.semitones, 19);
near(r.deviation, 1.955000865387, 'the pure twelfth is 1.955 cents wide of equal temperament', 1e-9);
assert.equal(r.interval, 'perfect twelfth');
assert.equal(r.harmonic, '3rd harmonic');
assert.equal(r.fraction.n, 3);
assert.equal(r.fraction.d, 1);
assert.equal(r.key, 'C4');
assert.equal(r.midi, 60);
near(r.baseFrequency, 261.6255653005986, 'C4 at A4 440', 1e-12);
near(r.frequency, 784.8766959017958, 'the stop sounds 3 x C4', 1e-12);
assert.equal(r.sounding.name, 'G5');
assert.equal(r.sounding.midi, 79);
near(r.sounding.cents, 1.955000865387, 'G5 is the nearest note', 1e-9);

// ---- The published sizes of the pure intervals, from the fixture.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/organ_stop_footage_vectors.json'), 'utf8'));
assert.ok(fixture.cases.length >= 30, 'fixture size');
for (const [ratio, cents] of Object.entries(fixture.pureCents)) {
  const feet = String(8 / Number(ratio));
  near(C.analyze({ ...base, footage: feet }).cents, cents, 'pure interval ' + ratio, 1e-9);
}

const compare = (label, actual, expected) => {
  if (expected === null || typeof expected === 'string' || typeof expected === 'boolean') {
    assert.equal(actual, expected, label);
    return;
  }
  if (typeof expected === 'number') {
    near(actual, expected, label);
    return;
  }
  if (Array.isArray(expected)) {
    assert.equal(actual.length, expected.length, label + ' length');
    expected.forEach((value, index) => compare(label + '[' + index + ']', actual[index], value));
    return;
  }
  for (const [key, value] of Object.entries(expected)) compare(label + ' ' + key, actual[key], value);
};

for (const testCase of fixture.cases) {
  if (testCase.kind === 'validation' || testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, testCase.name);
    continue;
  }
  compare(testCase.name, C.analyze(testCase.input), testCase.expected);
}

// ---- Identities that follow from the footage definition.
for (const footage of ['8/3', '4', '16/5', '1/2', '32/3', '8/7', '1/4', '64']) {
  const result = C.analyze({ ...base, footage, octave: '4' });
  const feet = footage.includes('/')
    ? Number(footage.split('/')[0]) / Number(footage.split('/')[1])
    : Number(footage);
  near(result.ratio * feet, 8, footage + ': ratio times footage is 8', 1e-12);
  near(result.frequency, result.baseFrequency * result.ratio, footage + ': frequency is base x ratio', 1e-12);
  near(result.cents, 1200 * Math.log2(result.ratio), footage + ': cents is 1200 log2 ratio', 1e-12);
  assert.ok(Math.abs(result.deviation) < 50, footage + ': the nearest note is within half a semitone');
  assert.equal(result.sounding.midi, Math.round(69 + 12 * Math.log2(result.frequency / result.a4)));
}

// Octave stops are exact powers of two, so they land on a note with no offset.
for (const [footage, semitones] of [['4', 12], ['2', 24], ['1', 36], ['16', -12], ['32', -24]]) {
  const result = C.analyze({ ...base, footage });
  assert.equal(result.semitones, semitones, footage + ' ft semitones');
  near(result.deviation, 0, footage + ' ft is exact in equal temperament', 1e-9);
  assert.ok(typeof result.harmonic === 'string' && result.harmonic.length > 0, footage + ' ft names its harmonic');
}

// Mutation ranks are pure harmonics and therefore off the equal-tempered note.
near(C.analyze({ ...base, footage: '8/5' }).deviation, -13.6862861351652, 'the pure major seventeenth is 13.686 cents narrow', 1e-9);
near(C.analyze({ ...base, footage: '4/3' }).deviation, 1.9550008653874, 'the pure nineteenth is 1.955 cents wide', 1e-9);
assert.equal(C.analyze({ ...base, footage: '16/3' }).harmonic, '3rd harmonic of the 16′ octave');
assert.equal(C.analyze({ ...base, footage: '32/3' }).harmonic, '3rd harmonic of the 32′ octave');
assert.equal(C.analyze({ ...base, footage: '16' }).harmonic, '1/2 of the 8′ frequency');
assert.equal(C.analyze({ ...base, footage: '8' }).harmonic, null);

// The reference pitch moves the sounding frequency in proportion.
const a415 = C.analyze({ ...base, footage: '8', note: 'A', a4: '415' });
near(a415.frequency, 415, 'A4 on an 8 ft stop at A4 415');
const a442 = C.analyze({ ...base, footage: '8', note: 'A', a4: '442' });
near(a442.frequency, 442, 'A4 on an 8 ft stop at A4 442');
near(a442.frequency / a415.frequency, 442 / 415, 'the reference pitch scales the result');

// Parsing: a fraction, a decimal and a comma decimal mark.
near(C.analyze({ ...base, footage: '2.6666666666666665' }).ratio, 3, 'a decimal footage of 8/3', 1e-9);
near(C.analyze({ ...base, footage: '2,6667' }).footage, 2.6667, 'a comma is a decimal mark');
near(C.analyze({ ...base, footage: '8 / 3' }).footage, 8 / 3, 'spaces around the slash are accepted');
near(C.analyze({ ...base, footage: '+4' }).footage, 4, 'a leading plus is accepted');
near(C.analyze({ ...base, octave: ' 5 ' }).octave, 5, 'surrounding spaces are ignored');

// Range guards on the sounding frequency.
assert.match(failure({ ...base, footage: '1/4', note: 'B', octave: '8' }), /above 20 kHz/);
assert.match(failure({ ...base, footage: '64', note: 'C', octave: '1' }), /below 8 Hz/);
near(C.analyze({ ...base, footage: '64', note: 'C', octave: '2' }).frequency, 8.175798915643707, 'the lowest accepted note', 1e-9);

// ---- Catalog contract.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const matches = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(matches.length, 1, 'slug must exist exactly once');
const entry = matches[0];
assert.equal(entry.name, 'Organ Stop Footage & Pitch Calculator');
assert.equal(entry.category, 'Music');
assert.equal(entry.subcategory, 'Conversion');
assert.equal(entry.risk, 'low');
assert.equal(entry.maturity, 'draft');
assert.equal(entry.reviewedAt, null);
assert.equal(entry.listed, true);
assert.equal(entry.legacyCategory, null);
assert.equal(new Set(entry.tags).size, entry.tags.length, 'duplicate tags');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'duplicate aliases');
assert.ok(entry.tags.includes('organ') && entry.tags.includes('footage'), 'tags name the subject');
assert.ok(entry.method.length > 800, 'method documents the model, the limits and the caveats');
assert.equal(entry.sources.length, 2);
assert.ok(entry.sources[0].url.startsWith('https://en.wikipedia.org/wiki/Organ_stop'), 'organ stop source url');
assert.ok(entry.sources[1].url.startsWith('https://en.wikipedia.org/wiki/Eight-foot_pitch'), 'eight-foot pitch source url');
assert.deepEqual(entry.testCases, fixture.cases, 'the catalog cases are the fixture cases');

// ---- Page contract: shared shell, accessible controls, no runtime foreign APIs.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|WebSocket/.test(html), 'network or storage API found');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'remote script');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'remote stylesheet');
assert.ok(!/on(?:click|input|change|submit)=/i.test(html), 'inline handler');
assert.ok(!/\beval\s*\(|new\s+Function\b/.test(html), 'unsafe script evaluation');
assert.ok(html.includes('<form id="stop-form" novalidate>'), 'form missing');
assert.ok(html.includes('type="submit"'), 'submit missing');
assert.ok(html.includes('role="alert"'), 'error announcement missing');
assert.ok(html.includes('aria-live="polite" aria-atomic="true"'), 'result region missing');
assert.ok(html.includes('/assets/app.js') && html.includes('/assets/style.css'), 'shared shell assets missing');
assert.ok(html.includes('<option value="8/3" selected>'), 'the Nazard is the default stop');
for (const id of ['footage', 'footage-custom', 'note', 'octave', 'a4']) {
  assert.ok(html.includes('for="' + id + '"'), 'missing label for ' + id);
  assert.ok(html.includes('id="' + id + '"'), 'missing control ' + id);
}
for (const id of ['stop-form', 'stop-err', 'stop-out', 'note', 'reset', 'submit', 'footage-custom-field']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing id ' + id);
}
assert.ok(html.includes('min-height:44px'), 'controls must stay at a 44 px touch target');
assert.ok(/@media \(max-width:360px\)/.test(html), 'small-screen rule missing');
assert.ok(!/style="[^"]*width:\s*\d{3,}px/.test(html), 'fixed wide inline styles');

const publicCount = catalog.tools.filter((tool) => tool.listed).length;
assert.equal(publicCount, 2605, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Music').length, 71, 'Music count');

console.log('organ-stop-footage: ' + fixture.cases.length + ' catalog cases, published cents constants, identities and page contracts passed');
