/* Amplifier damping planner: the damping factor and damping ratio at three
   impedance points, the cable's share of the source resistance, the level
   tilt a real load produces, the reverse target solve, an independent
   invariant sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'amplifier-damping-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* damping-core:start */';
const endMarker = '/* damping-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = DampingCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.build(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};
const payload = (changes) => Object.assign({
  df: '80', nominal: '8', peak: '30', min: '6.4', length: '3', section: '2.5', target: '0.5'
}, changes);
const near = (actual, expected, tolerance, label) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, label + ': ' + actual + ' != ' + expected);

// ---- Constants restated from the sources, not read from the page.
assert.equal(C.REFERENCE, 8, 'damping factor is referenced to 8 ohms');
assert.equal(C.COPPER, 0.0175, 'copper resistivity in ohm mm2 per metre');
assert.deepEqual(plain(C.SECTIONS), ['0.75', '1.5', '2.5', '4', '6']);

// ---- The default sample: DF 80, 8 ohms, 3 m of 2.5 mm2.
const sample = run({});
assert.equal(sample.zoutText, '0.10 ohms');
assert.equal(sample.cableText, '0.042 ohms');
assert.equal(sample.rsText, '0.142 ohms');
assert.equal(sample.dfNominalText, '56.3');
assert.equal(sample.ratioText, '0.983');
assert.equal(sample.tiltPeakText, '+0.11 dB');
assert.equal(sample.tiltMinText, '-0.04 dB');
assert.equal(sample.spreadText, '0.15 dB');
assert.equal(sample.lossText, '-0.15 dB');
assert.equal(sample.targetText, '0.661 ohms or less');
assert.equal(sample.warningCount, 0);
near(sample.zout, 8 / 80, 1e-12, 'output impedance');
near(sample.cable, 0.0175 * 6 / 2.5, 1e-12, 'cable resistance');
near(sample.rs, sample.zout + sample.cable, 1e-12, 'source resistance');
near(sample.dfNominal, 8 / sample.rs, 1e-12, 'damping factor at nominal');
near(sample.ratio, 8 / (8 + sample.rs), 1e-12, 'damping ratio');
assert.equal(sample.markers.length, 3, 'three markers');
assert.equal(sample.chart.length, 61, 'sixty-one chart points');
near(sample.chart[0].z, 1, 1e-12, 'chart starts at 1 ohm');
near(sample.chart[60].z, 50, 1e-12, 'chart ends at 50 ohms');

// ---- The tube amplifier makes the same cable look irrelevant and the
// amplifier's own output impedance dominate.
const tube = run(payload({ df: '4', nominal: '8', peak: '30', min: '6.4', length: '5', section: '0.75' }));
near(tube.zout, 2, 1e-12, 'a damping factor of 4 is 2 ohms');
near(tube.cable, 0.0175 * 10 / 0.75, 1e-12, 'cable of the tube case');
assert.ok(tube.zout > tube.cable * 5, 'the amplifier dominates the cable here');
near(tube.tiltPeak, 20 * Math.log10((30 * (8 + tube.rs)) / (8 * (30 + tube.rs))), 1e-12, 'tilt formula');
assert.ok(tube.tiltPeak > 1 && tube.tiltPeak < 2, 'about 1.5 dB at the peak');
assert.ok(tube.tiltMin < 0, 'the trough cuts the level');
assert.ok(tube.warningCount >= 1, 'a damping factor under 10 warns');

// ---- The cable can be the whole source resistance.
const thin = run(payload({ df: '1000', nominal: '8', peak: '30', min: '6.4', length: '50', section: '0.75', target: '0.6' }));
assert.ok(thin.cableShare > 99, 'fifty metres of thin wire is almost all of it');
assert.equal(thin.targetText, 'the cable alone is over budget', 'the cable exceeds the target on its own');
assert.ok(thin.warningCount >= 2, 'cable share and damping both warn');

// ---- Independent invariants over a sweep: no arithmetic is copied from the page.
const dampingFactors = [1, 2, 4, 10, 50, 80, 200, 1000];
const nominals = [1, 2, 4, 8, 16, 32];
const peakFactors = [1, 2, 4, 8];
const lengths = [0.1, 1, 3, 10, 50];
const sections = ['0.75', '1.5', '2.5', '4', '6'];
let swept = 0;
for (const df of dampingFactors){
  for (const nominal of nominals){
    for (const factor of peakFactors){
      const peak = Math.min(nominal * factor, 200);
      if (peak > 200 || peak < nominal) continue;
      const minimum = Math.max(0.5, Math.round(nominal * 0.8 * 1000) / 1000);
      if (minimum > nominal) continue;
      for (const length of lengths){
        for (const section of sections){
          const result = run({ df: String(df), nominal: String(nominal), peak: String(peak), min: String(minimum),
            length: String(length), section, target: '0.5' });
          const zout = 8 / df;
          const cable = 0.0175 * 2 * length / Number(section);
          const rs = zout + cable;
          near(result.zout, zout, 1e-12, 'zout');
          near(result.cable, cable, 1e-12, 'cable');
          near(result.rs, rs, 1e-12, 'rs');
          near(result.dfNominal, nominal / rs, 1e-9, 'df nominal');
          near(result.dfMinimum, minimum / rs, 1e-9, 'df minimum');
          near(result.dfPeak, peak / rs, 1e-9, 'df peak');
          near(result.ratio, nominal / (nominal + rs), 1e-12, 'damping ratio');
          assert.ok(result.ratio > 0 && result.ratio < 1, 'the damping ratio stays between 0 and 1');
          near(result.tiltPeak, 20 * Math.log10((peak * (nominal + rs)) / (nominal * (peak + rs))), 1e-9, 'tilt at peak');
          near(result.tiltMin, 20 * Math.log10((minimum * (nominal + rs)) / (nominal * (minimum + rs))), 1e-9, 'tilt at minimum');
          near(result.spread, result.tiltPeak - result.tiltMin, 1e-12, 'spread');
          assert.ok(result.spread >= -1e-12, 'the peak never sits below the trough');
          near(result.loss, 20 * Math.log10(nominal / (nominal + rs)), 1e-9, 'loss');
          assert.ok(result.loss <= 1e-12, 'the source resistance never adds level');
          if (result.reachable){
            assert.ok(result.maxRs > 0, 'the allowed resistance is positive');
            const atMax = 20 * Math.log10((peak * (nominal + result.maxRs)) / (nominal * (peak + result.maxRs)));
            near(atMax, 0.5, 1e-9, 'the allowed resistance produces the target');
            if (result.minDf !== null) near(8 / result.minDf + result.cable, result.maxRs, 1e-12, 'reverse through the cable');
          } else {
            assert.ok(result.maxTilt < 0.5, 'an unreachable target exceeds the peak limit');
          }
          assert.ok(result.notes.length <= 4, 'notes stay short');
          assert.ok(result.markers.every((marker) => marker.z >= 1 && marker.z <= 50), 'markers stay on the chart');
          swept += 1;
        }
      }
    }
  }
}
assert.ok(swept > 3000, 'the sweep covered ' + swept + ' plans');

// ---- Boundary behaviour.
const floor = run(payload({ df: '1' }));
assert.equal(floor.zoutText, '8.00 ohms', 'a damping factor of 1 is 8 ohms');
const ceiling = run(payload({ df: '1000', length: '0.1', section: '6' }));
assert.equal(ceiling.zoutText, '0.008 ohms', 'the 1000 ceiling');
const flat = run(payload({ peak: '8', min: '6.4' }));
assert.equal(flat.tiltPeakText, '0.00 dB', 'a peak at the nominal impedance does not lift the bass');
assert.equal(flat.maxTiltText, '0.00 dB');
assert.equal(flat.targetText, 'not reachable', 'no target is reachable without a peak');
const noDip = run(payload({ min: '8' }));
assert.equal(noDip.tiltMinText, '0.00 dB', 'a minimum at the nominal impedance has no dip');
assert.equal(noDip.spreadText, '0.11 dB', 'the spread is then the peak tilt alone');
const shortCable = run(payload({ df: '500', nominal: '4', peak: '20', min: '3', length: '0.1', section: '4' }));
assert.ok(shortCable.cable < 0.001, 'ten centimetres of 4 mm2 is under a milliohm');
const longCable = run(payload({ df: '500', nominal: '4', peak: '20', min: '3', length: '50', section: '0.75' }));
assert.ok(longCable.rs > 2, 'fifty metres of 0.75 mm2 is over two ohms');
const tight = run(payload({ df: '1000', nominal: '8', peak: '30', min: '6.4', length: '0.1', section: '6', target: '0.1' }));
assert.ok(tight.reachable, 'a tiny target is reachable with a high damping factor');

// ---- Refusals name the field and are the page's own messages.
assert.equal(failure(payload({ df: '' })), 'Damping factor is required.');
assert.equal(failure(payload({ df: 'eighty' })), 'Damping factor must be a number, such as 80.');
assert.equal(failure(payload({ df: '0' })), 'Damping factor must be from 1 to 1000.');
assert.equal(failure(payload({ df: '1001' })), 'Damping factor must be from 1 to 1000.');
assert.equal(failure(payload({ nominal: '' })), 'Nominal impedance is required.');
assert.equal(failure(payload({ nominal: '33' })), 'Nominal impedance must be from 1 to 32 ohms.');
assert.equal(failure(payload({ peak: '6' })), 'The impedance at resonance cannot be below the nominal impedance.');
assert.equal(failure(payload({ min: '9' })), 'The impedance minimum cannot be above the nominal impedance.');
assert.equal(failure(payload({ length: '0' })), 'Cable length must be from 0.1 to 50 metres.');
assert.equal(failure(payload({ section: '7' })), 'The conductor section "7" is not in the list.');
assert.equal(failure(payload({ target: '0' })), 'Target tilt must be from 0.1 to 6 dB.');
assert.equal(failure(payload({ target: '0,5' })), 'Target tilt must be a number in dB, such as 0.5.');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'Amplifier Damping & Impedance Planner');
assert.equal(record.category, 'Audio');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.added, '2026-12-09T08:10:00Z');
assert.ok(record.method.includes('8 / DF'), 'method names the damping-factor definition');
assert.ok(record.method.includes('0.0175'), 'method names the copper resistivity');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 150, 'guidance covers the limits');
assert.ok(record.guidance.length < 600, 'guidance stays short enough for the banner');
assert.equal(record.sources.length, 3, 'three sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry fetched URLs');
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 28, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 8, 'eight boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases){
  const data = {
    df: testCase.input.df,
    nominal: testCase.input.nominal,
    peak: testCase.input.peak,
    min: testCase.input.min,
    length: testCase.input.length,
    section: testCase.input.section,
    target: testCase.input.target
  };
  if (testCase.kind === 'validation'){
    assert.equal(failure(data), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(data);
  for (const [key, expected] of Object.entries(testCase.expected)){
    assert.deepEqual(actual[key], expected, testCase.name + ' ' + key);
    checked += 1;
  }
}
assert.ok(checked >= 100, 'the catalog cases pinned ' + checked + ' values');

// The new record's slug, name and aliases must not collide with any other record.
const keyOwners = new Map();
for (const tool of catalog.tools){
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])){
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)){
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['audio', 'amplifier', 'damping-factor', 'output-impedance']){
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.filter((tool) => tool.category === 'Audio').length, 71, 'Audio count');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2583, 'public tools');
assert.equal(catalog.tools.length, 2844, 'catalog records');
