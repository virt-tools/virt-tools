/* Regression checks for the LTC timecode frame builder: the shipped catalog cases, an
   independent reconstruction of the 80-bit word from the published bit map as a string of
   bits, the structural invariants of the field table, the drop-frame rules, the decoder's
   round trip and refusals, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ltc-timecode-frame-builder';
const pagePath = path.join(root, 'frontend/tools', slug, 'index.html');
const html = fs.readFileSync(pagePath, 'utf8');
const startMark = '/* ltc-frame-core:start */';
const endMark = '/* ltc-frame-core:end */';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMark.length);
assert.ok(!/document\.|window\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = LtcFrameCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Conversion');
assert.equal(catalog.tools.length, 3043, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2781, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 78, 'Video count');
assert.equal(record.sources.length, 2, 'the bit map is cited twice');
for (const source of record.sources) {
  assert.ok(/^https:\/\//.test(source.url), 'source url is absolute https: ' + source.url);
  assert.ok(source.title.length > 60, 'source title says what the page supports');
}
assert.ok(record.method.length > 1200 && record.method.length < 2600, 'method is a full explanation');
assert.ok(record.guidance.length > 80 && record.guidance.length < 400, 'guidance fits the notice');
assert.ok(record.testCases.filter((one) => one.kind === 'golden').length >= 6);
assert.ok(record.testCases.filter((one) => one.kind === 'boundary').length >= 3);
assert.ok(record.testCases.filter((one) => one.kind === 'validation').length >= 9);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record for the slug');
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one record for the name');

// No other record claims the name, an alias or this tool's new tags.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), record.name.toLowerCase(), 'name is unique: ' + other.slug);
  const aliases = (other.aliases || []).map((value) => value.toLowerCase());
  for (const alias of record.aliases) {
    assert.ok(!aliases.includes(alias.toLowerCase()), 'alias is unique: ' + alias + ' in ' + other.slug);
  }
  for (const tag of ['ltc', 'smpte', 'biphase-mark', 'frame-word']) {
    assert.ok(!(other.tags || []).includes(tag), tag + ' tag is unique: ' + other.slug);
  }
}

// ---- The shipped catalog cases, replayed against the core.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const run = () => (input.hex === undefined ? C.buildFrame(input, { quiet: true }) : C.decodeFrame(input));
  if (testCase.kind === 'validation') {
    assert.throws(run, (error) => {
      assert.equal(error.message, testCase.expectedError, testCase.name);
      return true;
    }, 'case should be refused: ' + testCase.name);
  } else {
    const result = run();
    for (const [key, value] of Object.entries(testCase.expected)) {
      assert.equal(result[key], value, testCase.name + ': ' + key);
    }
    replayed += 1;
  }
}

// ---- An independent reconstruction of the word, built as a string of bits.
function oracleWord(input) {
  const nominal = { 24: 24, 25: 25, '29.97df': 30, '29.97ndf': 30, 30: 30 }[input.rate];
  const drop = input.rate === '29.97df';
  const bits = new Array(80).fill('0');
  const put = (startAt, width, digit) => {
    for (let i = 0; i < width; i += 1) bits[startAt + i] = String((digit >> i) & 1);
  };
  const hours = Number(input.hours);
  const minutes = Number(input.minutes);
  const seconds = Number(input.seconds);
  const frames = Number(input.frames);
  put(0, 4, frames % 10);
  put(8, 2, Math.floor(frames / 10));
  put(16, 4, seconds % 10);
  put(24, 3, Math.floor(seconds / 10));
  put(32, 4, minutes % 10);
  put(40, 3, Math.floor(minutes / 10));
  put(48, 4, hours % 10);
  put(56, 2, Math.floor(hours / 10));
  [4, 12, 20, 28, 36, 44, 52, 60].forEach((startAt, index) => {
    put(startAt, 4, parseInt(input.user[index], 16));
  });
  bits[10] = drop ? '1' : '0';
  bits[11] = input.color ? '1' : '0';
  '0011111111111101'.split('').forEach((bit, index) => { bits[64 + index] = bit; });
  const ones = bits.filter((bit, index) => index !== 27 && bit === '1').length;
  bits[27] = String((80 - ones) % 2);
  const bytes = [];
  for (let b = 0; b < 10; b += 1) {
    let value = 0;
    for (let i = 0; i < 8; i += 1) value += Number(bits[b * 8 + i]) * (2 ** i);
    bytes.push(value);
  }
  const hex = bytes.map((value) => value.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  let count = (hours * 3600 + minutes * 60 + seconds) * nominal + frames;
  if (drop) {
    const elapsed = 60 * hours + minutes;
    count -= 2 * (elapsed - Math.floor(elapsed / 10));
  }
  return { hex, count, parity: Number(bits[27]), ones: bits.filter((bit) => bit === '1').length };
}

const users = ['20261216', '00000000', 'FFFFFFFF', 'A1B2C3D4', '0F0F0F0F', 'DEADBEEF'];
let checked = 0;
for (const rate of ['24', '25', '29.97df', '29.97ndf', '30']) {
  const top = C.RATES[rate].nominal - 1;
  for (let hours = 0; hours < 24; hours += 5) {
    for (let minutes = 0; minutes < 60; minutes += 9) {
      for (let seconds = 0; seconds < 60; seconds += 13) {
        for (let frames = 0; frames <= top; frames += 3) {
          if (rate === '29.97df' && seconds === 0 && minutes % 10 !== 0 && frames < 2) continue;
          const input = {
            hours: String(hours), minutes: String(minutes), seconds: String(seconds),
            frames: String(frames), rate,
            user: users[(hours + minutes + seconds + frames) % users.length],
            color: (hours + minutes + seconds + frames) % 4 === 0
          };
          const expected = oracleWord(input);
          const result = C.buildFrame(input, { quiet: true });
          assert.equal(result.hex, expected.hex, 'hex matches the bit map: ' + JSON.stringify(input));
          assert.equal(result.frameNumber, expected.count, 'frame count: ' + JSON.stringify(input));
          assert.equal(result.parityBit, expected.parity, 'parity bit: ' + JSON.stringify(input));
          assert.equal(result.ones, expected.ones, 'ones: ' + JSON.stringify(input));

          // The decoder reads the same frame back.
          const back = C.decodeFrame({ hex: expected.hex });
          assert.equal(back.timecode, result.timecode, 'round trip timecode');
          assert.equal(back.userBits, result.userBits, 'round trip user bits');
          assert.equal(back.dropFrame, result.dropFrame, 'round trip drop frame');
          assert.equal(back.colorFrame, result.colorFrame, 'round trip colour frame');
          assert.equal(back.parityBit, result.parityBit, 'round trip parity');
          checked += 1;
        }
      }
    }
  }
}
assert.ok(checked > 2000, 'the grid covers the whole accepted envelope: ' + checked);

// ---- Structural invariants of the frame itself.
const sample = C.buildFrame({ hours: '1', minutes: '2', seconds: '3', frames: '4', rate: '25', user: 'ABCDEF01' });
const rows = sample.rows;
assert.equal(rows.length, C.ROW_SPEC.length, 'every field has a row');
let cursor = 0;
for (const row of rows) {
  const [from, to] = row.range.split('–').map(Number);
  assert.equal(from, cursor, 'the field table covers every bit once: ' + row.range);
  assert.ok(to >= from, 'range is ascending: ' + row.range);
  cursor = to + 1;
}
assert.equal(cursor, 80, 'the field table ends at bit 79');
assert.equal(rows[rows.length - 1].value, '0011 1111 1111 1101', 'the sync word is shown');
assert.ok(sample.hex.endsWith('FC BF'), 'bytes 8 and 9 are the sync word');
assert.equal(sample.hex.split(' ').length, 10, 'ten bytes');
assert.equal(sample.bits.filter((bit) => bit).length % 2, 0, 'a frame carries an even number of ones');
assert.equal(sample.ones, sample.bits.filter((bit) => bit).length, 'the ones count matches the bits');
assert.ok(!/undefined|NaN/.test(sample.hex), 'no placeholder in the output');

// The correction bit keeps the number of zeroes in every 80-bit word even, which is what
// leaves the sync word in the same phase from frame to frame.
for (const user of ['00000000', 'FFFFFFFF', '12345678', 'ABCDEF01']) {
  const frame = C.buildFrame({ hours: '23', minutes: '45', seconds: '6', frames: '7', rate: '30', user, color: true });
  const zeros = frame.bits.filter((bit) => !bit).length;
  assert.equal(zeros % 2, 0, 'an even number of zeroes: ' + user);
  const withoutCorrection = frame.bits.filter((bit, index) => index !== 27 && !bit).length;
  assert.equal(withoutCorrection % 2, 1 - frame.parityBit, 'the correction bit fixes the zero parity: ' + user);
}

// Drop-frame numbering skips two labels a minute and stays in step with the clock.
const minute = [];
for (let minutes = 0; minutes < 12; minutes += 1) {
  minute.push(C.frameCount(0, minutes, 0, 2, '29.97df'));
}
assert.equal(minute[0], 2, 'the first frame after midnight');
assert.equal(minute[1] - minute[0], 1798, 'a minute that skips two labels holds 1,798 frames');
assert.equal(minute[10] - minute[9], 1800, 'the tenth minute keeps all 1,800 labels');
assert.equal(C.frameCount(1, 0, 0, 0, '29.97df'), 107892, 'an hour of drop-frame');
assert.equal(C.frameCount(1, 0, 0, 0, '30'), 108000, 'an hour of 30 fps');
assert.equal(C.frameCount(1, 0, 0, 0, '25'), 90000, 'an hour of 25 fps');
assert.equal(C.countText(107892), '107,892', 'the count is grouped for reading');

// ---- Refusals beyond the catalog cases.
const base = { hours: '0', minutes: '0', seconds: '0', frames: '0', rate: '29.97df', user: '00000000' };
assert.throws(() => C.buildFrame({ ...base, seconds: '0', minutes: '1', frames: '1' }), /skips frames 00 and 01/);
assert.doesNotThrow(() => C.buildFrame({ ...base, minutes: '10', frames: '0' }));
assert.throws(() => C.buildFrame({ ...base, user: '  ' }), /hexadecimal digits/);
assert.throws(() => C.buildFrame({ ...base, hours: '  ' }), /Enter the hours/);
assert.throws(() => C.decodeFrame({ hex: '20 04 20 68 10 20 11 60 FC BF 00' }), /twenty hexadecimal/);
assert.throws(() => C.decodeFrame({ hex: 'zz 04 20 68 10 20 11 60 FC BF' }), /twenty hexadecimal/);
assert.doesNotThrow(() => C.decodeFrame({ hex: '0x2004206810201160FCBF' }));

// ---- The page contract.
assert.ok(html.includes('<html lang="en">'), 'language');
assert.ok(html.includes('name="viewport"'), 'viewport');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet');
assert.ok(html.includes('/assets/app.js'), 'shared scripts');
assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(html), 'the page fetches nothing external');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.ok(html.includes('<title>LTC Timecode Frame Builder'), 'title names the tool');
for (const id of ['mode', 'hours', 'minutes', 'seconds', 'frames', 'rate', 'user', 'color', 'hex']) {
  assert.ok(html.includes('id="' + id + '"'), 'field is present: ' + id);
}
assert.equal((html.match(/<option value="(24|25|29\.97df|29\.97ndf|30)"/g) || []).length, 5, 'five frame rates');
assert.ok(html.includes('<button type="submit"'), 'submit button');
assert.ok(html.includes('type="button" class="secondary" id="reset"'), 'reset button');
assert.ok(html.includes('aria-live="polite"'), 'the result is announced');
assert.ok(html.includes('<table class="sweep"'), 'the bit table is present');
assert.ok(html.includes('class="table-scroll"'), 'the table scrolls on narrow screens');
assert.ok(html.includes('overflow-wrap'), 'long values wrap on narrow screens');
assert.ok(html.includes('VT_LTC_FRAME_TEST'), 'a browser probe handle is exposed');
assert.ok(!/localStorage|sessionStorage|document\.cookie/.test(html), 'the page stores nothing');

console.log('ltc timecode frame builder: all checks passed (' + replayed + ' catalog cases, ' + checked + ' grid cases)');
