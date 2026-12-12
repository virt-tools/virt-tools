/* POCSAG codeword decoder: the 32-bit codeword, the BCH(31,21) repair, the batch and
   frame layout, the seven-bit text, the parser refusals, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'pocsag-codeword-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* pocsag-core:start */';
const endMarker = '/* pocsag-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = PocsagCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text, charset) => plain(C.decode(text, charset || 'alpha'));
const failure = (text, charset) => {
  try { C.decode(text, charset || 'alpha'); } catch (error) { return error.message; }
  return null;
};

// ---- An independent model of the published format: polynomial long division on bit
// ---- strings, text encoded one seven-bit group per character, and a repair found by
// ---- trying every single and every pair of bit flips instead of using syndromes.
const GENERATOR_BITS = '11101101001'; // x^10 + x^9 + x^8 + x^6 + x^5 + x^3 + 1

function polyRemainder(bits) {
  const work = bits.split('');
  for (let index = 0; index <= work.length - 11; index += 1) {
    if (work[index] === '1') {
      for (let offset = 0; offset < 11; offset += 1) {
        work[index + offset] = work[index + offset] === GENERATOR_BITS[offset] ? '0' : '1';
      }
    }
  }
  return work.slice(-10).join('');
}

const bitsOf = (value, width) => value.toString(2).padStart(width, '0');

function buildWord(infoBits) {
  assert.equal(infoBits.length, 21);
  const block = infoBits + polyRemainder(infoBits + '0000000000');
  const parity = block.split('').filter((bit) => bit === '1').length % 2;
  return parseInt(block + String(parity), 2);
}

function wordBits(value) {
  return bitsOf(value >>> 0, 32);
}

function isValidWord(value) {
  const bits = wordBits(value);
  const block = bits.slice(0, 31);
  const parity = block.split('').filter((bit) => bit === '1').length % 2;
  return polyRemainder(block) === '0000000000' && Number(bits[31]) === parity;
}

function repairOf(value) {
  if (isValidWord(value)) return { status: 'clean', positions: [] };
  const singles = [];
  for (let bit = 0; bit < 32; bit += 1) {
    if (isValidWord((value ^ (1 << bit)) >>> 0)) singles.push(32 - bit);
  }
  if (singles.length === 1) return { status: 'repaired', positions: singles };
  const pairs = [];
  for (let first = 0; first < 32; first += 1) {
    for (let second = first + 1; second < 32; second += 1) {
      if (isValidWord((value ^ (1 << first) ^ (1 << second)) >>> 0)) {
        pairs.push([32 - second, 32 - first]);
      }
    }
  }
  if (pairs.length === 1) return { status: 'repaired', positions: pairs[0] };
  return { status: 'uncorrectable', positions: [] };
}

function addressWord(address, func) {
  return buildWord('0' + bitsOf(address, 18) + bitsOf(func, 2));
}

function messageWord(data) {
  return buildWord('1' + bitsOf(data, 20));
}

function textBits(text) {
  return [...text].map((character) => bitsOf(character.charCodeAt(0), 7).split('').reverse().join('')).join('');
}

function messageWords(text) {
  const bits = textBits(text);
  const words = [];
  for (let offset = 0; offset < bits.length; offset += 20) {
    words.push(messageWord(parseInt(bits.slice(offset, offset + 20).padEnd(20, '0'), 2)));
  }
  return words;
}

const hex = (value) => (value >>> 0).toString(16).toUpperCase().padStart(8, '0');
const SYNC = 0x7CD215D8;
const IDLE = 0x7A89C197;

// ---- Constants and the anchors that prove the generator is the one POCSAG uses.
assert.equal(C.SYNC, SYNC);
assert.equal(C.IDLE, IDLE);
assert.equal(C.GENERATOR, 0x769);
assert.equal(C.BLOCK_BITS, 31);
assert.equal(C.BATCH_WORDS, 16);
assert.equal(C.MAX_WORDS, 2048);
assert.equal(C.DEFAULT_CHARSET, 'alpha');
assert.equal(polyRemainder(GENERATOR_BITS + '0000000000'), '0000000000', 'the generator divides itself');
assert.equal(polyRemainder(wordBits(IDLE).slice(0, 31)), '0000000000', 'the idle codeword is a valid BCH block');
assert.equal(polyRemainder(wordBits(SYNC).slice(0, 31)), '0000000000', 'the sync codeword is a valid BCH block');
assert.equal(C.remainder(IDLE >>> 1), 0);
assert.equal(C.remainder(SYNC >>> 1), 0);
assert.equal(isValidWord(IDLE), true);
assert.equal(isValidWord(SYNC), true);
assert.equal(isValidWord(0x00000000), true, 'an all-zero word is a valid codeword');
assert.equal(isValidWord(0xFFFFFFFF), true, 'an all-ones word is a valid codeword');
assert.equal(C.ones(0), 0);
assert.equal(C.ones(0x7FFFFFFF), 31);
assert.equal(C.bitString(0x5, 4), '0101');
assert.equal(C.hex8(0x7A89C197), '7A89C197');
assert.equal(C.hex8(0x0000ABCD), '0000ABCD');

// ---- The page's integer division agrees with the string model on every single-bit error.
for (let bit = 0; bit < 31; bit += 1) {
  assert.equal(C.remainder(1 << bit), parseInt(polyRemainder(bitsOf(1 << bit, 31)), 2), 'syndrome of bit ' + bit);
}

// ---- Words built by the model read back as the same address, function and data.
const addressSamples = [[0, 0], [1, 0], [154320, 0], [154320, 3], [262143, 3], [131071, 1], [12345, 2]];
addressSamples.forEach(([address, func]) => {
  const word = addressWord(address, func);
  const read = plain(C.readWord(word));
  assert.equal(read.kind, 'address', `kind for ${address}/${func}`);
  assert.equal(read.address, address, `address for ${address}/${func}`);
  assert.equal(read.function, func, `function for ${address}/${func}`);
  assert.equal(read.status, 'clean');
  assert.equal(read.hex, hex(word));
});

const dataSamples = [0, 1, 0xFFFFF, 0x80000, 0x12345, 0x00001];
dataSamples.forEach((data) => {
  const word = messageWord(data);
  const read = plain(C.readWord(word));
  assert.equal(read.kind, 'message', 'kind for data ' + data);
  assert.equal(read.data, data, 'data for ' + data);
  assert.equal(read.dataBits, bitsOf(data, 20));
  assert.equal(read.dataHex, data.toString(16).toUpperCase().padStart(5, '0'), 'data hex for ' + data);
});

// ---- One and two wrong bits are repaired to the same word the model finds, three are not.
const repairBase = addressWord(154320, 0);
const flipSamples = [[3], [20], [30], [0], [31], [11, 27], [4, 5], [0, 7], [20, 31]];
flipSamples.forEach((flips) => {
  let damaged = repairBase;
  flips.forEach((bit) => { damaged = (damaged ^ (1 << bit)) >>> 0; });
  const model = repairOf(damaged);
  const fixed = plain(C.correct(damaged));
  assert.equal(fixed.status, model.status, 'repair status for flips ' + flips.join(','));
  assert.deepEqual(fixed.corrections, model.positions, 'repair positions for flips ' + flips.join(','));
  if (model.status === 'repaired') {
    assert.equal(isValidWord(fixed.code), true, 'the repaired word is a valid codeword');
    const reread = plain(C.readWord(damaged));
    assert.equal(reread.kind, 'address');
    assert.equal(reread.address, 154320);
  }
});

const badTriple = (repairBase ^ (1 << 20) ^ (1 << 5) ^ (1 << 9)) >>> 0;
assert.equal(repairOf(badTriple).status, 'uncorrectable');
const broken = plain(C.correct(badTriple));
assert.equal(broken.status, 'uncorrectable');
assert.equal(broken.code, null);
assert.equal(broken.syndrome, C.remainder(badTriple >>> 1));

// ---- A wrong parity bit alone is repaired without touching the block.
const parityOnly = (repairBase ^ 1) >>> 0;
assert.equal(isValidWord(repairBase), true);
const parityFixed = plain(C.correct(parityOnly));
assert.equal(parityFixed.status, 'repaired');
assert.deepEqual(parityFixed.corrections, [32]);
assert.equal(parityFixed.code, repairBase);

// ---- A page built entirely by the model decodes to its own text and capcode.
const ric = 987654;
const address = ric >> 3;
const frame = ric & 7;
const stream = [SYNC, ...Array(frame * 2).fill(IDLE), addressWord(address, 2), ...messageWords('Call me at 5'), IDLE];
const decoded = run(stream.map(hex).join(' '), 'alpha');
assert.equal(decoded.count, stream.length);
assert.equal(decoded.batches, 1);
assert.equal(decoded.messages.length, 1);
assert.equal(decoded.messages[0].capcode, ric, 'the frame number completes the capcode');
assert.equal(decoded.messages[0].function, 2);
assert.equal(decoded.messages[0].frame, frame);
assert.equal(decoded.messages[0].text, 'Call me at 5');
assert.equal(decoded.messages[0].characters, 12);
assert.equal(decoded.repaired, 0);
assert.equal(decoded.broken, 0);
assert.equal(decoded.words[0].kind, 'sync');
assert.equal(decoded.words[decoded.count - 1].kind, 'idle');

// ---- The same address in another frame is another capcode.
const moved = [SYNC, ...Array(10).fill(IDLE), addressWord(address, 2), ...messageWords('Hi'), IDLE];
const movedResult = run(moved.map(hex).join(' '), 'alpha');
assert.equal(movedResult.messages[0].frame, 5);
assert.equal(movedResult.messages[0].capcode, (address << 3) + 5);
assert.equal(movedResult.messages[0].text, 'Hi');

// ---- Without a sync codeword the frame is unknown and no capcode is invented.
const unsynced = run([addressWord(address, 0), ...messageWords('Hi')].map(hex).join(' '), 'alpha');
assert.equal(unsynced.synced, false);
assert.equal(unsynced.messages[0].capcode, null);
assert.equal(unsynced.messages[0].frame, null);
assert.equal(unsynced.messages[0].address, address);
assert.equal(unsynced.messages[0].text, 'Hi');

// ---- Every character that fits seven bits survives the round trip.
const texts = ['A', 'POCSAG TEST', 'Hi! 42', '~[]{}_', 'abcdefghijklmnopqrstuvwxyz', '0123456789'];
texts.forEach((text) => {
  const result = run([SYNC, addressWord(1234 >> 3, 0), ...messageWords(text), IDLE].map(hex).join(' '), 'alpha');
  assert.equal(result.messages[0].text, text, 'text round trip: ' + text);
  assert.equal(result.messages[0].characters, text.length);
});

// ---- Numeric pages read four-bit digits; trailing zeros count as fill.
const numericBits = '1234'.split('').map((digit) => bitsOf(Number(digit), 4).split('').reverse().join('')).join('');
const numericWord = messageWord(parseInt(numericBits.padEnd(20, '0'), 2));
const numeric = run([SYNC, addressWord(1, 0), numericWord].map(hex).join(' '), 'numeric');
assert.equal(numeric.charset, 'numeric');
assert.equal(numeric.messages[0].text, '1234');
assert.equal(numeric.messages[0].characters, 4);
assert.equal(numeric.messages[0].paddingCharacters, 1);
assert.ok(numeric.messages[0].warnings.join(' ').includes('Trailing zeros'), 'the fill is explained');

// ---- Parsing: separators, case, prefixes, long runs and the word limit.
assert.deepEqual(plain(C.parseCodewords('7CD215D8')), [SYNC]);
assert.deepEqual(plain(C.parseCodewords('7cd215d8')), [SYNC]);
assert.deepEqual(plain(C.parseCodewords('0x7CD215D8, 0X7a89c197')), [SYNC, IDLE]);
assert.deepEqual(plain(C.parseCodewords('7CD215D8\n7A89C197\t4B5A0780')), [SYNC, IDLE, 0x4B5A0780]);
assert.deepEqual(plain(C.parseCodewords('7CD215D87A89C197')), [SYNC, IDLE]);
assert.equal(plain(C.parseCodewords('  7CD215D8  ')).length, 1);

// ---- Refusals, exactly as the page words them.
assert.equal(failure(''), 'Paste at least one codeword in hexadecimal, such as 7CD215D8.');
assert.equal(failure('   '), 'Paste at least one codeword in hexadecimal, such as 7CD215D8.');
assert.equal(failure('7CD215D8 4B5A07G0'), 'Codeword 2 contains G, which is not a hexadecimal digit; a codeword uses 0 to 9 and A to F.');
assert.equal(failure('7CD215D8 4A5A780'), 'Codeword 2 is 7 hexadecimal digits; every POCSAG codeword is exactly 8.');
assert.equal(failure('7CD215D8 4'), 'Codeword 2 is 1 hexadecimal digit; every POCSAG codeword is exactly 8.');
assert.equal(failure('4B5A07804B5A07'), 'Codeword 1 is 14 hexadecimal digits; a run longer than 8 digits must be a multiple of 8, because every codeword is exactly 8.');
assert.equal(failure(Array(2049).fill('7A89C197').join(' ')),
  'This decoder reads at most 2048 codewords at a time; 2049 were pasted.');
assert.equal(plain(C.parseCodewords(Array(2048).fill('7A89C197').join(' '))).length, 2048, 'the limit itself is allowed');

// ---- The default sample is a complete, clean batch that carries its own text.
const sample = run(C.SAMPLE, 'alpha');
assert.equal(C.parseCodewords(C.SAMPLE).length, 17);
assert.equal(sample.count, 17);
assert.equal(sample.batches, 1);
assert.equal(sample.repaired, 0);
assert.equal(sample.broken, 0);
assert.equal(sample.orphans, 0);
assert.equal(sample.messages.length, 1);
assert.equal(sample.messages[0].text, 'POCSAG TEST');
assert.equal(sample.messages[0].capcode, 1234560);
assert.equal(sample.messages[0].characters, 11);
assert.equal(sample.messages[0].paddingBits, 3);
assert.equal(sample.words[0].kind, 'sync');
assert.equal(sample.words[1].kind, 'address');

// ---- The catalog record and its cases replay field by field.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record present');
assert.equal(record.name, 'POCSAG Codeword Decoder');
assert.equal(record.category, 'Communications Engineering');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.added >= '2026-12-10', 'added date');
assert.equal(record.sources.length, 1, 'one fetched citation');
assert.equal(record.sources[0].url, 'https://www.itu.int/rec/R-REC-M.584/en');
assert.ok(record.sources[0].title.includes('M.584-2'), 'the citation names the recommendation');
assert.ok(record.description.length > 80 && record.description.length < 240);
assert.ok(record.method.length > 900, 'the method explains the layout and the repair');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
for (const tag of ['communications-engineering', 'pocsag', 'pager', 'bch', 'error-correction']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(record.aliases.length, 8);
assert.ok(!catalog.tools.some((tool) => tool.slug !== slug
  && [...tool.aliases, tool.name].some((value) => String(value).toLowerCase() === 'pocsag decoder')),
  'no other record claims the POCSAG decoder name');
assert.ok(Array.isArray(record.testCases) && record.testCases.length >= 20, 'test cases present');

function resolve(result, path) {
  let node = result;
  for (const part of path.split('.')) {
    node = Array.isArray(node) ? (part === 'length' ? node.length : node[Number(part)]) : node[part];
  }
  return node;
}

const counts = { golden: 0, boundary: 0, validation: 0 };
let checked = 0;
for (const testCase of record.testCases) {
  counts[testCase.kind] = (counts[testCase.kind] || 0) + 1;
  const input = testCase.input;
  if (testCase.expectedError) {
    assert.equal(failure(input.text, input.charset), testCase.expectedError, testCase.name);
    continue;
  }
  const result = run(input.text, input.charset);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.deepEqual(resolve(result, key), value, `${testCase.name}: ${key}`);
    checked += 1;
  }
}
assert.ok(counts.golden >= 5 && counts.boundary >= 12 && counts.validation >= 4, JSON.stringify(counts));

// ---- Counts the release ships.
assert.equal(catalog.tools.length, 2906, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2644, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Communications Engineering').length, 73,
  'Communications Engineering count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 5, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="words">/.test(html) && /<textarea id="words"/.test(html), 'the codeword field has a label');
assert.ok(/<label for="charset">/.test(html) && /<select id="charset">/.test(html), 'the text mode is selectable');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/overflow-x:auto/.test(html), 'the codeword table scrolls on a narrow screen');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb, so no page back link');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('pocsag codeword decoder: ' + record.testCases.length + ' catalog cases ('
  + counts.golden + ' golden, ' + counts.boundary + ' boundary, ' + counts.validation + ' validation), '
  + checked + ' replayed fields, ' + flipSamples.length + ' flip samples and the page contract pass');
