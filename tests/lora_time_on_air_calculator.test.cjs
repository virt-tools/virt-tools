/* LoRa time on air: the symbol-count formula against an independent Decimal
   oracle, the LDRO threshold, monotonic directions, validation messages, the
   catalog record and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'lora-time-on-air-calculator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* airtime-core:start */';
const endMarker = '/* airtime-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AirtimeCore;', sandbox);
const C = sandbox.module.exports;

const failure = (fn) => {
  try { fn(); } catch (error) { return error.message; }
  return null;
};
const close = (got, expected, label) =>
  assert.ok(Math.abs(got - expected) <= 1e-6, label + ': got ' + got + ', expected ' + expected);
const run = (input) => C.plan(input);
const base = Object.assign({}, C.DEFAULTS);
const withInput = (patch) => Object.assign({}, base, patch);

// ---- Constants and limits.
assert.equal(C.LDRO_THRESHOLD_S, 0.016, 'the 16 ms low data rate threshold');
assert.equal(C.LIMITS.payloadBytes.join(','), '1,255');
assert.equal(C.LIMITS.preambleSymbols.join(','), '6,1024');
assert.deepEqual(Array.from(C.SPREADING_FACTORS), ['7', '8', '9', '10', '11', '12']);
assert.deepEqual(Array.from(C.BANDWIDTHS), ['125', '250', '500']);
assert.deepEqual(Array.from(C.CODING_RATES), ['1', '2', '3', '4']);
assert.deepEqual(Array.from(C.HEADER_MODES), ['explicit', 'implicit']);
assert.deepEqual(Array.from(C.CRC_MODES), ['on', 'off']);

// ---- Symbol time is 2^SF / BW, checked independently for every SF and BW.
for (const sf of ['7', '8', '9', '10', '11', '12']) {
  for (const bw of ['125', '250', '500']) {
    const result = run(withInput({ sf, bw }));
    close(result.tSymMs, Math.pow(2, Number(sf)) / (Number(bw) * 1000) * 1000,
      'symbol time at SF' + sf + ' on ' + bw + ' kHz');
    assert.equal(result.ldro, result.tSymMs > 16, 'LDRO follows the 16 ms symbol threshold');
  }
}

// ---- The payload symbol count, recomputed from the formula's parts.
const symbolCount = (sf, bw, cr, pl, pre, header, crc) => run(withInput({
  sf: String(sf), bw: String(bw), cr: String(cr), payload: String(pl),
  preamble: String(pre), header, crc
}));
for (const [sf, bw, cr, pl, header, crc] of [
  [7, 125, 1, 20, 'explicit', 'on'], [8, 250, 2, 128, 'explicit', 'off'],
  [10, 125, 1, 10, 'implicit', 'on'], [12, 125, 4, 255, 'explicit', 'on'],
  [11, 250, 4, 40, 'explicit', 'on'], [12, 500, 3, 100, 'explicit', 'on']
]) {
  const result = symbolCount(sf, bw, cr, pl, 8, header, crc);
  const de = (Math.pow(2, sf) / (bw * 1000)) > 0.016 ? 1 : 0;
  const numerator = 8 * pl - 4 * sf + 28 + (crc === 'on' ? 16 : 0) - (header === 'implicit' ? 20 : 0);
  const expected = 8 + Math.max(Math.ceil(numerator / (4 * (sf - 2 * de))) * (cr + 4), 0);
  assert.equal(result.payloadSymbols, expected, 'payload symbols at SF' + sf + '/' + bw);
  close(result.totalMs, result.preambleMs + result.payloadMs, 'total is preamble plus payload');
}

// ---- Pinned from an independent Decimal model of the same formula.
const pinned = [
  ['the page defaults', {}, 1.024, 43, 56.576, false],
  ['SF9, 125 kHz, 4/6, 50 bytes, 12 symbol preamble', { sf: '9', cr: '2', payload: '50', preamble: '12' }, 4.096, 80, 394.24, false],
  ['SF12 on 500 kHz, 100 bytes', { sf: '12', bw: '500', cr: '3', payload: '100' }, 8.192, 127, 1140.736, false],
  ['SF11 on 250 kHz, 40 bytes', { sf: '11', bw: '250', cr: '4', payload: '40' }, 8.192, 72, 690.176, false],
  ['SF10 with an implicit header', { sf: '10', payload: '10', header: 'implicit' }, 8.192, 18, 247.808, false],
  ['SF12 on 125 kHz, 255 bytes', { sf: '12', cr: '4', payload: '255' }, 32.768, 416, 14032.896, true],
  ['SF7 on 500 kHz, one byte, no CRC', { bw: '500', cr: '4', payload: '1', preamble: '6', header: 'implicit', crc: 'off' }, 0.256, 8, 4.672, false],
  ['SF8 on 250 kHz, 128 bytes, no CRC', { sf: '8', bw: '250', cr: '2', payload: '128', preamble: '16', crc: 'off' }, 1.024, 200, 225.536, false]
];
for (const [label, patch, tSym, symbols, total, ldro] of pinned) {
  const result = run(withInput(patch));
  close(result.tSymMs, tSym, label + ' symbol time');
  assert.equal(result.payloadSymbols, symbols, label + ' payload symbols');
  close(result.totalMs, total, label + ' total time on air');
  assert.equal(result.ldro, ldro, label + ' low data rate setting');
}

// ---- The preamble is (n + 4.25) symbols.
for (const preamble of [6, 8, 16, 64, 1024]) {
  const result = run(withInput({ preamble: String(preamble) }));
  close(result.preambleMs, (preamble + 4.25) * result.tSymMs, 'preamble duration at ' + preamble);
}

// ---- Duty cycle and bit rate follow from the airtime.
const sample = run(withInput({ sf: '9', cr: '3', payload: '77', preamble: '10' }));
close(sample.dutyIntervalS, sample.totalMs / 10, '1% duty cycle is 100 packets of airtime');
close(sample.packetsPerHour, 36 / (sample.totalMs / 1000), 'packets per hour at 1%');
close(sample.bitRateKbps, 9 * 125000 / Math.pow(2, 9) * 4 / 7 / 1000, 'raw bit rate');

// ---- Directions the model must obey.
assert.ok(run(withInput({ sf: '9' })).totalMs > run(withInput({ sf: '7' })).totalMs, 'a higher SF is slower');
assert.ok(run(withInput({ bw: '250' })).totalMs < run(withInput({ bw: '125' })).totalMs, 'a wider bandwidth is faster');
assert.ok(run(withInput({ payload: '40' })).totalMs > run(withInput({ payload: '20' })).totalMs, 'a longer payload is slower');
assert.ok(run(withInput({ cr: '4' })).totalMs > run(withInput({ cr: '1' })).totalMs, 'a weaker coding rate is slower');
assert.ok(run(withInput({ header: 'implicit' })).totalMs < run(withInput({ header: 'explicit' })).totalMs, 'an implicit header is faster');
assert.ok(run(withInput({ crc: 'off' })).totalMs < run(withInput({ crc: 'on' })).totalMs, 'no CRC is faster');

// ---- Boundaries the model still accepts.
const floor = run(withInput({ bw: '500', cr: '4', payload: '1', preamble: '6', header: 'implicit', crc: 'off' }));
close(floor.totalMs, 4.672, 'the 1 byte, 6 symbol floor');
assert.equal(floor.warnings.length, 0, 'the floor trips no warning');
const ceiling = run(withInput({ sf: '12', cr: '4', payload: '255', preamble: '1024' }));
close(ceiling.totalMs, 47325.184, 'the 255 byte, 1024 symbol ceiling');
assert.equal(ceiling.warnings.length, 2, 'the ceiling warns about LDRO and dwell time');
assert.ok(/3 seconds/.test(ceiling.warnings.join(' ')), 'the long packet warns');
const overThreshold = run(withInput({ sf: '11' }));
assert.equal(overThreshold.ldro, true, 'SF11 on 125 kHz needs low data rate optimization');
assert.ok(/16 ms/.test(overThreshold.warnings.join(' ')), 'the LDRO warning is shown');
const underThreshold = run(withInput({ sf: '12', bw: '500' }));
assert.equal(underThreshold.ldro, false, 'SF12 on 500 kHz is under the 16 ms symbol threshold');
assert.equal(underThreshold.warnings.length, 0, 'a fast packet trips no warning');

// ---- Validation messages, exactly as the page shows them.
assert.equal(failure(() => run(withInput({ payload: '' }))), 'Enter the payload length.');
assert.equal(failure(() => run(withInput({ payload: 'twenty' }))), 'Payload length must be a whole number.');
assert.equal(failure(() => run(withInput({ payload: '12.5' }))), 'Payload length must be a whole number.');
assert.equal(failure(() => run(withInput({ payload: '0' }))), 'Enter a payload length from 1 to 255 bytes.');
assert.equal(failure(() => run(withInput({ payload: '256' }))), 'Enter a payload length from 1 to 255 bytes.');
assert.equal(failure(() => run(withInput({ preamble: '' }))), 'Enter the preamble length.');
assert.equal(failure(() => run(withInput({ preamble: 'eight' }))), 'Preamble length must be a whole number.');
assert.equal(failure(() => run(withInput({ preamble: '5' }))), 'Enter a preamble length from 6 to 1024 symbols.');
assert.equal(failure(() => run(withInput({ preamble: '1025' }))), 'Enter a preamble length from 6 to 1024 symbols.');
assert.equal(failure(() => run(withInput({ sf: '6' }))), 'Choose a spreading factor from 7 to 12.');
assert.equal(failure(() => run(withInput({ sf: '13' }))), 'Choose a spreading factor from 7 to 12.');
assert.equal(failure(() => run(withInput({ sf: '7.5' }))), 'Choose a spreading factor from 7 to 12.');
assert.equal(failure(() => run(withInput({ bw: '62.5' }))), 'Choose a bandwidth of 125, 250 or 500 kHz.');
assert.equal(failure(() => run(withInput({ bw: '1000' }))), 'Choose a bandwidth of 125, 250 or 500 kHz.');
assert.equal(failure(() => run(withInput({ cr: '0' }))), 'Choose a coding rate from 4/5 to 4/8.');
assert.equal(failure(() => run(withInput({ cr: '5' }))), 'Choose a coding rate from 4/5 to 4/8.');
assert.equal(failure(() => run(withInput({ header: 'none' }))), 'Choose the header mode from the list.');
assert.equal(failure(() => run(withInput({ crc: 'maybe' }))), 'Choose the CRC setting from the list.');

// ---- Catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'LoRa Time on Air Calculator');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Estimation & calculation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.deepEqual(record.tags, ['communications', 'lora', 'lorawan', 'airtime', 'time-on-air',
  'spreading-factor', 'chirp', 'estimation-calculation']);
assert.ok(record.aliases.includes('LoRa Airtime Calculator'), 'the airtime alias is present');
assert.ok(record.aliases.includes('LoRaWAN Air Time Calculator'), 'the LoRaWAN alias is present');
assert.equal(record.sources.length, 2, 'two sources');
assert.ok(record.sources[0].url.endsWith('.pdf'), 'cites the designer guide PDF');
assert.ok(record.sources[0].title.includes('AN1200.13'), 'names the application note');
assert.ok(record.sources[1].title.includes('16 ms'), 'cites the low data rate mandate');
assert.ok(record.method.includes('8 x PL - 4 x SF + 28 + 16 x CRC - 20 x IH'), 'method states the symbol formula');
assert.ok(record.method.includes('2^SF / BW'), 'method states the symbol time');
assert.ok(record.method.includes('16 ms'), 'method states the LDRO threshold');
assert.ok(record.description.length > 80 && record.description.endsWith('browser.'),
  'the description says the page runs locally');
assert.equal(record.testCases.length, 34, 'the catalog carries every case');
assert.equal(record.testCases.filter((item) => item.kind === 'golden').length, 8, 'eight golden cases');
assert.equal(record.testCases.filter((item) => item.kind === 'boundary').length, 8, 'eight boundary cases');
assert.equal(record.testCases.filter((item) => item.kind === 'validation').length, 18, 'eighteen validation cases');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug is unique');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name is unique');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 70,
  'Communications Engineering count');
assert.equal(catalog.tools.length, 2835, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2574, 'public tools');

// ---- Replay every case stored in the record.
for (const item of record.testCases) {
  if (item.kind === 'validation') {
    assert.equal(failure(() => run(item.input)), item.expected.error, 'replay ' + item.name);
    continue;
  }
  const got = run(item.input);
  for (const field of ['sf', 'bwKhz', 'cr', 'codingRate', 'payloadBytes', 'preambleSymbols',
    'headerMode', 'crcEnabled', 'ldro', 'tSymMs', 'preambleMs', 'payloadSymbols', 'payloadMs',
    'totalMs', 'bitRateKbps', 'dutyIntervalS', 'packetsPerHour']) {
    if (item.expected[field] === undefined) continue;
    if (typeof item.expected[field] === 'number' && typeof got[field] === 'number'
      && field !== 'payloadSymbols' && field !== 'sf' && field !== 'bwKhz' && field !== 'cr') {
      close(got[field], item.expected[field], 'replay ' + item.name + ' ' + field);
    } else {
      assert.equal(got[field], item.expected[field], 'replay ' + item.name + ' ' + field);
    }
  }
  const expectedWarnings = (item.expected.ldro ? 1 : 0) + (item.expected.totalMs > 3000 ? 1 : 0);
  assert.equal(got.warnings.length, expectedWarnings, 'replay ' + item.name + ' warning count');
}

// ---- Page contract.
assert.ok(html.includes('<div id="site-header"></div>'), 'the shared header mount is present');
assert.ok(html.includes('/assets/app.js'), 'the shared shell script is loaded');
assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is loaded');
assert.ok(!/https?:\/\//.test(html), 'the page makes no third-party request');
assert.ok(!html.includes('\u0000'), 'no NUL bytes');
assert.ok(!/\bfetch\(|XMLHttpRequest|\beval\(/.test(html), 'no network or eval');
assert.ok(html.includes('<h1>LoRa Time on Air Calculator</h1>'), 'the page heading');
assert.ok(html.includes('16 ms'), 'the note states the low data rate threshold');
assert.ok(html.includes('Nothing is uploaded'), 'the note stays local');
const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'ids are unique');
for (const control of ['sf', 'bw', 'cr', 'payload', 'preamble', 'header', 'crc']) {
  assert.ok(new RegExp('<label\\b[^>]*\\bfor="' + control + '"').test(html), 'label for ' + control);
  assert.ok(ids.includes(control), 'control id ' + control);
}
for (const id of ['airtime-form', 'err', 'out', 'facts', 'warnings']) {
  assert.ok(ids.includes(id), 'element id ' + id);
}
for (const selected of ['value="7" selected', 'value="125" selected', 'value="1" selected',
  'value="explicit" selected', 'value="on" selected',
  'id="payload" type="text" inputmode="numeric" autocomplete="off" value="20"',
  'id="preamble" type="text" inputmode="numeric" autocomplete="off" value="8"']) {
  assert.ok(html.includes(selected), 'the page starts from its defaults: ' + selected);
}
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('inputmode="numeric"'), 'numeric keyboards on phones');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no external script');

console.log('lora time on air calculator: all checks passed');
