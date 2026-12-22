/* PTP message decoder: the IEEE 1588-2008 common header, message bodies,
   correctionField scaling, flags, TLV framing, an independently written builder
   and reader over a random sweep, the catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'ptp-message-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* ptp-message-core:start */';
const endMarker = '/* ptp-message-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|localStorage|fetch\(|XMLHttpRequest/.test(coreSource),
  'the core stays free of DOM, storage and network access');
const C = vm.runInThisContext('(function(){\n' + coreSource + '\nreturn PtpMessageCore;\n})', { filename: 'ptp-core.js' })();

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'PTP Message Decoder');
assert.equal(record.category, 'IT & Networking');
assert.equal(record.subcategory, 'Packet analysis');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.added, '2026-12-22T19:01:21Z');
for (const tag of ['it-&-networking', 'ptp', 'ieee-1588', 'packet-analysis', 'wire-format', 'time-synchronization', 'networking', 'reference']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.ok(record.aliases.length >= 8, 'aliases cover the search spellings');
assert.ok(record.method.includes('IEEE 1588-2008') && record.method.includes('correctionField'), 'method names the standard and the correction field');
assert.ok(record.method.includes('Table 20') && record.method.includes('Table 6') && record.method.includes('Table 7'), 'method names the flag, accuracy and time source tables');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.guidance.length > 150 && record.guidance.length < 500, 'guidance is a short banner');
assert.ok(record.guidance.includes('PTPv1') && record.guidance.includes('version 2'), 'guidance states the version limit');
assert.equal(record.sources.length, 7, 'seven sources are cited');
assert.ok(record.sources.every((source) => /^https:\/\//.test(source.url)), 'sources carry https URLs');
for (const fragment of ['linuxptp/master/msg.h', 'linuxptp/master/ddt.h', 'linuxptp/master/tlv.h',
  'kernelkit.org/infix/latest/ptp/', 'zaryob.github.io/wire/ptp-announce/',
  'cisco.com/c/en/us/support/docs/switches/nexus-9000-series-switches/221497-troubleshoot-precision-time-protocol-pt.html',
  'iol.unh.edu/sites/default/files/testsuites/1588/']) {
  assert.ok(record.sources.some((source) => source.url.includes(fragment)), 'source present: ' + fragment);
}

// ---- Independent helpers written from the byte offsets of IEEE 1588-2008 clause 13.
const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexBytes = (bytes, from, to) => bytes.slice(from, to).map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const u16 = (bytes, at) => (bytes[at] * 256) + bytes[at + 1];
const u32 = (bytes, at) => ((bytes[at] * 16777216) + (bytes[at + 1] * 65536) + (bytes[at + 2] * 256) + bytes[at + 3]) >>> 0;
const s64 = (bytes, at) => {
  let value = 0n;
  for (let i = 0; i < 8; i += 1) value = (value << 8n) | BigInt(bytes[at + i]);
  if (value >= (1n << 63n)) value -= (1n << 64n);
  return value;
};
const put16 = (out, value) => { out.push((value >>> 8) & 255, value & 255); };
const put32 = (out, value) => { out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255); };
const put64 = (out, value) => {
  let big = BigInt(value);
  if (big < 0n) big += (1n << 64n);
  for (let i = 7; i >= 0; i -= 1) out.push(Number((big >> BigInt(i * 8)) & 255n));
};
const stampBytes = (seconds, nanoseconds) => {
  const out = [];
  let big = BigInt(seconds);
  for (let i = 5; i >= 0; i -= 1) out.push(Number((big >> BigInt(i * 8)) & 255n));
  put32(out, nanoseconds);
  return out;
};
const portBytes = (clock, port) => [...clock, (port >>> 8) & 255, port & 255];
const tlvBytes = (type, value) => {
  const out = [];
  put16(out, type);
  put16(out, value.length);
  out.push(...value);
  return out;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase()).join(' ');

const FLAGS = [
  [0x0100, 'alternateMasterFlag'], [0x0200, 'twoStepFlag'], [0x0400, 'unicastFlag'],
  [0x2000, 'profileSpecific1'], [0x4000, 'profileSpecific2'], [0x8000, 'secureFlag'],
  [0x0001, 'leap61'], [0x0002, 'leap59'], [0x0004, 'currentUtcOffsetValid'],
  [0x0008, 'ptpTimescale'], [0x0010, 'timeTraceable'], [0x0020, 'frequencyTraceable'],
  [0x0040, 'synchronizationUncertain'],
];
const TYPES = {0: 'Sync', 1: 'Delay_Req', 2: 'Pdelay_Req', 3: 'Pdelay_Resp', 8: 'Follow_Up', 9: 'Delay_Resp', 10: 'Pdelay_Resp_Follow_Up', 11: 'Announce', 12: 'Signaling', 13: 'Management'};
const CONTROL = {0: 'Sync', 1: 'Delay_Req', 2: 'Follow_Up', 3: 'Delay_Resp', 4: 'Management', 5: 'All others'};
const TLV_NAMES = {1: 'MANAGEMENT', 2: 'MANAGEMENT_ERROR_STATUS', 3: 'ORGANIZATION_EXTENSION', 4: 'REQUEST_UNICAST_TRANSMISSION', 5: 'GRANT_UNICAST_TRANSMISSION', 6: 'CANCEL_UNICAST_TRANSMISSION', 7: 'ACKNOWLEDGE_CANCEL_UNICAST_TRANSMISSION', 8: 'PATH_TRACE', 9: 'ALTERNATE_TIME_OFFSET_INDICATOR'};
const ACCURACY = {0x20: '25 ns', 0x21: '100 ns', 0x22: '250 ns', 0x23: '1 us', 0x24: '2.5 us', 0x25: '10 us', 0x26: '25 us', 0x27: '100 us', 0x28: '250 us', 0x29: '1 ms', 0x2a: '2.5 ms', 0x2b: '10 ms', 0x2c: '25 ms', 0x2d: '100 ms', 0x2e: '250 ms', 0x2f: '1 s', 0x30: '10 s', 0x31: 'worse than 10 s', 0xfe: 'unknown'};
const TIMESOURCE = {0x10: 'atomic clock', 0x20: 'GPS', 0x30: 'terrestrial radio', 0x40: 'PTP', 0x50: 'NTP', 0x60: 'hand set', 0x90: 'other', 0xa0: 'internal oscillator'};

const flagText = (flags) => {
  const names = FLAGS.filter(([bit]) => flags & bit).map(([, name]) => name);
  const reserved = flags & 0x1800;
  const parts = names.slice();
  if (reserved) parts.push('reserved bits 0x' + reserved.toString(16).padStart(4, '0'));
  return parts.length ? parts.join(', ') : 'none';
};
const correctionText = (raw) => {
  const negative = raw < 0n;
  const magnitude = negative ? -raw : raw;
  const units = ((magnitude * 1000000n) + 32768n) / 65536n;
  const whole = units / 1000000n;
  const frac = units % 1000000n;
  let text = whole.toString() + '.' + frac.toString().padStart(6, '0');
  if (negative && units !== 0n) text = '-' + text;
  return text + ' ns';
};
const stampText = (seconds, nanoseconds) => {
  let text = seconds + '.' + String(nanoseconds).padStart(9, '0') + ' s';
  if (seconds === 0 && nanoseconds === 0) text += ' (zero)';
  return text;
};
const logText = (value) => {
  if (value === 127) return '127 - not applicable';
  if (value >= -30 && value <= 30) {
    const seconds = Math.pow(2, value);
    if (seconds >= 1) return value + ' - ' + seconds + ' s';
    return value + ' - ' + (seconds * 1000).toFixed(3) + ' ms';
  }
  return value + ' - outside the range this page expands';
};
const accuracyText = (code) => {
  if (Object.prototype.hasOwnProperty.call(ACCURACY, code)) return '0x' + code.toString(16).padStart(2, '0') + ' - ' + ACCURACY[code];
  if (code >= 0x80 && code <= 0xfd) return '0x' + code.toString(16).padStart(2, '0') + ' - profile specific';
  return '0x' + code.toString(16).padStart(2, '0') + ' - reserved';
};
const timeSourceText = (code) => {
  if (Object.prototype.hasOwnProperty.call(TIMESOURCE, code)) return '0x' + code.toString(16).padStart(2, '0') + ' - ' + TIMESOURCE[code];
  if (code >= 0xf0 && code <= 0xfe) return '0x' + code.toString(16).padStart(2, '0') + ' - profile specific';
  return '0x' + code.toString(16).padStart(2, '0') + ' - reserved';
};
const clockText = (bytes, at) => bytes.slice(at, at + 8).map((b) => b.toString(16).padStart(2, '0')).join(':');
const readStamp = (bytes, at) => {
  const seconds = (u16(bytes, at) * 4294967296) + u32(bytes, at + 2);
  const nanoseconds = u32(bytes, at + 6);
  return {seconds: seconds, nanoseconds: nanoseconds, text: stampText(seconds, nanoseconds), rawHex: hexBytes(bytes, at, at + 10)};
};
const readPort = (bytes, at) => {
  const identity = clockText(bytes, at);
  const port = u16(bytes, at + 8);
  return {clockIdentity: identity, portNumber: port, text: identity + ' port ' + port};
};
const readTlvs = (bytes, from, to) => {
  const list = [];
  let at = from;
  while (at < to) {
    const type = u16(bytes, at);
    const length = u16(bytes, at + 2);
    const shown = Math.min(length, 32);
    let valueHex = hexBytes(bytes, at + 4, at + 4 + shown);
    if (length > 32) valueHex += ' ...';
    list.push({type: type, typeHex: '0x' + type.toString(16).padStart(4, '0'), name: TLV_NAMES[type] || 'type 0x' + type.toString(16).padStart(4, '0'), length: length, valueHex: valueHex});
    at += 4 + length;
  }
  return list;
};
const readMessage = (bytes) => {
  const type = bytes[0] & 15;
  const transport = bytes[0] >> 4;
  const major = bytes[1] & 15;
  const minor = bytes[1] >> 4;
  const messageLength = u16(bytes, 2);
  const flags = u16(bytes, 6);
  const correction = s64(bytes, 8);
  const clockIdentity = clockText(bytes, 20);
  const portNumber = u16(bytes, 28);
  const logByte = bytes[33];
  const log = logByte >= 128 ? logByte - 256 : logByte;
  const result = {
    headline: TYPES[type] + ' message',
    subline: 'PTPv' + major + '.' + minor + ', domain ' + bytes[4] + ', ' + bytes.length + ' bytes',
    typeNumber: type, typeName: TYPES[type], versionMajor: major, versionMinor: minor, versionText: major + '.' + minor,
    transportSpecific: transport,
    transportName: transport === 0 ? 'IEEE 1588' : transport === 1 ? 'IEEE 802.1AS (gPTP)' : transport === 2 ? 'CMLDS' : 'profile specific',
    transportText: '0x' + transport.toString(16) + ' - ' + (transport === 0 ? 'IEEE 1588' : transport === 1 ? 'IEEE 802.1AS (gPTP)' : transport === 2 ? 'CMLDS' : 'profile specific'),
    messageLength: messageLength, byteLength: bytes.length, trailingBytes: bytes.length - messageLength,
    domainNumber: bytes[4],
    flagsRaw: flags, flagsHex: '0x' + flags.toString(16).padStart(4, '0'), flagsText: flagText(flags),
    flagNames: FLAGS.filter(([bit]) => flags & bit).map(([, name]) => name),
    correctionRaw: correction.toString(), correctionText: correctionText(correction),
    clockIdentity: clockIdentity, portNumber: portNumber, sourcePortText: clockIdentity + ' port ' + portNumber,
    sequenceId: u16(bytes, 30), controlField: bytes[32], controlName: CONTROL[bytes[32]] || 'reserved',
    logMessageInterval: log, logIntervalText: logText(log),
    body: {}, warnings: [], notes: [],
  };
  let body;
  if (type === 0 || type === 1 || type === 8) {
    const key = type === 8 ? 'preciseOriginTimestamp' : 'originTimestamp';
    body = {};
    body[key] = readStamp(bytes, 34);
  } else if (type === 2) {
    body = {originTimestamp: readStamp(bytes, 34), reservedPortIdentity: readPort(bytes, 44)};
  } else if (type === 3) {
    body = {requestReceiptTimestamp: readStamp(bytes, 34), requestingPortIdentity: readPort(bytes, 44)};
  } else if (type === 9) {
    body = {receiveTimestamp: readStamp(bytes, 34), requestingPortIdentity: readPort(bytes, 44)};
  } else if (type === 10) {
    body = {responseOriginTimestamp: readStamp(bytes, 34), requestingPortIdentity: readPort(bytes, 44)};
  } else if (type === 11) {
    body = {
      originTimestamp: readStamp(bytes, 34),
      currentUtcOffset: u16(bytes, 44) >= 32768 ? u16(bytes, 44) - 65536 : u16(bytes, 44),
      grandmasterPriority1: bytes[47],
      grandmasterClockQuality: {clockClass: bytes[48], clockAccuracy: '0x' + bytes[49].toString(16).padStart(2, '0'), clockAccuracyText: accuracyText(bytes[49]), offsetScaledLogVariance: u16(bytes, 50), offsetScaledLogVarianceHex: '0x' + u16(bytes, 50).toString(16).padStart(4, '0')},
      grandmasterPriority2: bytes[52],
      grandmasterIdentity: clockText(bytes, 53),
      stepsRemoved: u16(bytes, 61),
      timeSource: '0x' + bytes[63].toString(16).padStart(2, '0'),
      timeSourceText: timeSourceText(bytes[63]),
    };
  } else if (type === 12) {
    body = {targetPortIdentity: readPort(bytes, 34), tlvs: readTlvs(bytes, 44, messageLength)};
  } else {
    const action = bytes[46] & 15;
    body = {targetPortIdentity: readPort(bytes, 34), startingBoundaryHops: bytes[44], boundaryHops: bytes[45], actionField: action, actionName: action <= 4 ? ['GET', 'SET', 'RESPONSE', 'COMMAND', 'ACKNOWLEDGE'][action] : 'unknown', tlvs: readTlvs(bytes, 48, messageLength)};
  }
  result.body = body;
  result.tlvs = body.tlvs || [];
  return result;
};

let seed = 0x50495054;
const rand = () => { seed = ((seed * 1664525) + 1013904223) >>> 0; return seed; };
const rint = (n) => rand() % n;
const rbytes = (n) => Array.from({length: n}, () => rint(256));
const rclock = () => rbytes(8);
const TYPES_LIST = [0, 1, 2, 3, 8, 9, 10, 11, 12, 13];
const LOGS = [-30, -10, -3, -1, 0, 1, 5, 30, 127];
const randomMessage = () => {
  const type = TYPES_LIST[rint(TYPES_LIST.length)];
  const minor = rint(2);
  const domain = rint(256);
  const port = rint(65536);
  const seq = rint(65536);
  const clock = rclock();
  const log = type === 1 ? 127 : LOGS[rint(LOGS.length)];
  const flags = type === 11 ? 0x003c : (type === 0 ? 0 : (rint(2) ? 0x0200 : 0));
  const seconds = rint(2) ? 0 : Math.floor(rand() * 1000000);
  const nanoseconds = rint(2) ? 0 : rint(1000000000);
  const correction = (() => {
    let value = 0n;
    for (const b of rbytes(8)) value = (value << 8n) | BigInt(b);
    if (value >= (1n << 63n)) value -= (1n << 64n);
    return value;
  })();
  const body = [];
  const stamp = (sec, ns) => body.push(...stampBytes(sec, ns));
  const otherClock = rclock();
  const otherPort = rint(65536);
  if (type === 0 || type === 1 || type === 8) {
    stamp(seconds, nanoseconds);
  } else if (type === 2) {
    stamp(seconds, nanoseconds);
    body.push(...new Array(10).fill(0));
  } else if (type === 3 || type === 9 || type === 10) {
    stamp(seconds, nanoseconds);
    body.push(...portBytes(otherClock, otherPort));
  } else if (type === 11) {
    stamp(seconds, nanoseconds);
    const utcOffset = rint(65536) - 32768;
    body.push((utcOffset >> 8) & 255, utcOffset & 255, 0, rint(256), rint(256));
    const accuracyChoices = [0x20, 0x21, 0x22, 0xfe, 0x31, 0x55];
    body.push(accuracyChoices[rint(accuracyChoices.length)]);
    const variance = rint(65536);
    put16(body, variance);
    body.push(rint(256));
    body.push(...rclock());
    put16(body, rint(65536));
    const timeChoices = [0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x90, 0xa0, 0xfe, 0x77];
    body.push(timeChoices[rint(timeChoices.length)]);
  } else if (type === 12) {
    body.push(...portBytes(otherClock, otherPort));
    const count = 1 + rint(3);
    for (let i = 0; i < count; i += 1) {
      const tlvType = 1 + rint(9);
      const len = rint(13) * 2;
      body.push(...tlvBytes(tlvType, rbytes(len)));
    }
  } else {
    body.push(...portBytes(otherClock, otherPort));
    const action = rint(5);
    body.push(rint(256), rint(256), action, 0);
    body.push(...tlvBytes(1, rbytes(rint(13) * 2)));
    const extra = rint(3);
    for (let i = 0; i < extra; i += 1) {
      body.push(...tlvBytes(2 + rint(8), rbytes(rint(13) * 2)));
    }
  }
  const bytes = [];
  bytes.push((0 << 4) | type);
  bytes.push((minor << 4) | 2);
  put16(bytes, 34 + body.length);
  bytes.push(domain, 0);
  put16(bytes, flags);
  put64(bytes, correction);
  put32(bytes, 0);
  bytes.push(...clock);
  put16(bytes, port);
  put16(bytes, seq);
  bytes.push(type === 13 ? 4 : type === 0 ? 0 : type === 1 ? 1 : type === 8 ? 2 : type === 9 ? 3 : 5);
  bytes.push(log & 255);
  bytes.push(...body);
  return bytes;
};

const topKeys = ['headline', 'subline', 'typeNumber', 'typeName', 'versionMajor', 'versionMinor', 'versionText',
  'transportSpecific', 'transportName', 'transportText', 'messageLength', 'byteLength', 'trailingBytes',
  'domainNumber', 'flagsRaw', 'flagsHex', 'flagsText', 'correctionRaw', 'correctionText', 'clockIdentity',
  'portNumber', 'sourcePortText', 'sequenceId', 'controlField', 'controlName', 'logMessageInterval', 'logIntervalText'];
let swept = 0;
for (let round = 0; round < 200; round += 1) {
  const bytes = randomMessage();
  const text = hexstr(bytes);
  const actual = plain(C.decode(text));
  const expected = readMessage(bytes);
  for (const key of topKeys) assert.equal(actual[key], expected[key], 'random ' + round + ' ' + key);
  assert.equal(actual.flagsText, expected.flagsText, 'random ' + round + ' flagsText');
  assert.equal(actual.correctionText, expected.correctionText, 'random ' + round + ' correctionText');
  assert.deepEqual(actual.body, expected.body, 'random ' + round + ' body');
  assert.deepEqual(actual.tlvs, expected.tlvs, 'random ' + round + ' tlvs');
  assert.deepEqual(actual.warnings, [], 'random ' + round + ' warnings');
  assert.deepEqual(actual.notes, [], 'random ' + round + ' notes');
  swept += 1;
}

// ---- Published anchors and boundary arithmetic, built by hand.
const header = (type, bodyLength, options = {}) => {
  const out = [];
  out.push(((options.transport || 0) << 4) | type);
  out.push(((options.minor || 0) << 4) | (options.major === undefined ? 2 : options.major));
  put16(out, 34 + bodyLength);
  out.push(options.domain || 0, options.octet5 || 0);
  put16(out, options.flags || 0);
  put64(out, options.correction || 0);
  put32(out, options.mts || 0);
  out.push(...(options.clock || [0x00, 0x00, 0x5e, 0xff, 0xfe, 0x00, 0x53, 0x01]));
  put16(out, options.port === undefined ? 1 : options.port);
  put16(out, options.seq === undefined ? 7 : options.seq);
  const defaultControl = {0: 0, 1: 1, 2: 5, 3: 5, 8: 2, 9: 3, 10: 5, 11: 5, 12: 5, 13: 4}[type];
  out.push(options.control === undefined ? (defaultControl === undefined ? 5 : defaultControl) : options.control);
  out.push((options.log === undefined ? 0xfd : options.log) & 255);
  return out;
};

// Default page sample: one-step Sync, 2.5 ns correction, 1767225638.123456789 s.
const sampleText = '00 02 00 2C 00 00 00 00 00 00 00 00 00 02 80 00 00 00 00 00 00 00 5E FF FE 00 53 01 00 01 00 07 00 FD 00 00 69 55 B9 26 07 5B CD 15';
const sample = run(sampleText);
assert.equal(sample.headline, 'Sync message');
assert.equal(sample.subline, 'PTPv2.0, domain 0, 44 bytes');
assert.equal(sample.flagsText, 'none');
assert.equal(sample.correctionText, '2.500000 ns');
assert.equal(sample.correctionRaw, '163840');
assert.equal(sample.clockIdentity, '00:00:5e:ff:fe:00:53:01');
assert.equal(sample.sequenceId, 7);
assert.equal(sample.controlName, 'Sync');
assert.equal(sample.logIntervalText, '-3 - 125.000 ms');
assert.equal(sample.body.originTimestamp.text, '1767225638.123456789 s');
assert.deepEqual(sample.warnings, []);
assert.deepEqual(sample.notes, []);

// Each flag bit maps to its published name.
for (const [bit, name] of FLAGS) {
  const bytes = header(0, 10, {flags: bit});
  bytes.push(...stampBytes(1, 0));
  const decoded = run(hexstr(bytes));
  assert.ok(decoded.flagsText.includes(name), 'flag name ' + name + ' for ' + bit.toString(16));
}
// Two-step Sync with a zero timestamp carries the Follow_Up note.
{
  const bytes = header(0, 10, {flags: 0x0200});
  bytes.push(...stampBytes(0, 0));
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.flagsText, 'twoStepFlag');
  assert.equal(decoded.body.originTimestamp.text, '0.000000000 s (zero)');
  assert.equal(decoded.notes.length, 1);
  assert.ok(decoded.notes[0].includes('Follow_Up'));
}
// correctionField scaling anchors: 2.5 ns is 0x28000, -3.5 ns is -229376.
{
  const cases = [[0n, '0.000000 ns'], [1n, '0.000015 ns'], [-1n, '-0.000015 ns'], [32768n, '0.500000 ns'],
    [-32768n, '-0.500000 ns'], [163840n, '2.500000 ns'], [-229376n, '-3.500000 ns'],
    [(1n << 63n) - 1n, '140737488355327.999985 ns'], [-(1n << 63n), '-140737488355328.000000 ns']];
  for (const [raw, text] of cases) {
    const bytes = header(0, 10, {correction: raw});
    bytes.push(...stampBytes(1, 0));
    const decoded = run(hexstr(bytes));
    assert.equal(decoded.correctionText, text, 'correction ' + raw.toString());
    assert.equal(decoded.correctionRaw, raw.toString(), 'correction raw ' + raw.toString());
  }
}
// Timestamp 48-bit seconds and 32-bit nanoseconds split at the field boundary.
{
  const seconds = (1n << 47n) + 12345n;
  const bytes = header(0, 10);
  bytes.push(...stampBytes(seconds, 987654321));
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.body.originTimestamp.seconds, Number(seconds));
  assert.equal(decoded.body.originTimestamp.nanoseconds, 987654321);
  assert.equal(decoded.body.originTimestamp.text, seconds.toString() + '.987654321 s');
}
// Announce field offsets: clock quality at 48-51, identity at 53-60, timeSource at 63.
{
  const gm = [0xdd, 0xee, 0xff, 0xff, 0xfe, 0x33, 0x44, 0x55];
  const body = [];
  body.push(...stampBytes(1767225640, 0));
  body.push(0x00, 37, 0); // currentUtcOffset 37, reserved octet
  body.push(128, 6, 0x21); // priority1, clockClass, accuracy 100 ns
  body.push(0x4e, 0x5d); // offsetScaledLogVariance 20061
  body.push(128); // priority2
  body.push(...gm);
  body.push(0x00, 0x01, 0x20); // stepsRemoved 1, timeSource GPS
  const bytes = header(11, body.length, {flags: 0x003c, log: 1});
  bytes.push(...body);
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.headline, 'Announce message');
  assert.equal(decoded.flagsText, 'currentUtcOffsetValid, ptpTimescale, timeTraceable, frequencyTraceable');
  assert.equal(decoded.body.originTimestamp.text, '1767225640.000000000 s');
  assert.equal(decoded.body.currentUtcOffset, 37);
  assert.equal(decoded.body.grandmasterPriority1, 128);
  assert.equal(decoded.body.grandmasterClockQuality.clockClass, 6);
  assert.equal(decoded.body.grandmasterClockQuality.clockAccuracyText, '0x21 - 100 ns');
  assert.equal(decoded.body.grandmasterClockQuality.offsetScaledLogVarianceHex, '0x4e5d');
  assert.equal(decoded.body.grandmasterClockQuality.offsetScaledLogVariance, 20061);
  assert.equal(decoded.body.grandmasterPriority2, 128);
  assert.equal(decoded.body.grandmasterIdentity, 'dd:ee:ff:ff:fe:33:44:55');
  assert.equal(decoded.body.stepsRemoved, 1);
  assert.equal(decoded.body.timeSource, '0x20');
  assert.equal(decoded.body.timeSourceText, '0x20 - GPS');
  assert.deepEqual(decoded.warnings, []);
  assert.deepEqual(decoded.notes, []);
}
// Management action nibble and TLV framing.
{
  const body = [...portBytes([0xaa, 0xbb, 0xcc, 0xff, 0xfe, 0x00, 0x11, 0x22], 2), 0, 0, 0x04, 0, ...tlvBytes(1, [0x20, 0x05])];
  const bytes = header(13, body.length, {log: 127});
  bytes.push(...body);
  const decoded = run(hexstr(bytes));
  assert.equal(decoded.body.actionField, 4);
  assert.equal(decoded.body.actionName, 'ACKNOWLEDGE');
  assert.equal(decoded.body.targetPortIdentity.text, 'aa:bb:cc:ff:fe:00:11:22 port 2');
  assert.equal(decoded.tlvs.length, 1);
  assert.equal(decoded.tlvs[0].name, 'MANAGEMENT');
  assert.equal(decoded.tlvs[0].length, 2);
  assert.equal(decoded.tlvs[0].valueHex, '20 05');
}
// Refusals before any body is read.
assert.equal(failure(''), 'Paste the hex bytes of a PTP message, such as 00 02 00 2c 00 00 02 00.');
assert.equal(failure('00 02 00 2C'), 'A PTP message header is 34 bytes; 4 were pasted.');
{
  const bytes = header(0, 10);
  bytes[1] = 1;
  bytes.push(...stampBytes(0, 0));
  assert.equal(failure(hexstr(bytes)), 'Only PTP version 2 is decoded; this message declares version 1.');
}
{
  const bytes = header(5, 10);
  bytes.push(...stampBytes(0, 0));
  assert.equal(failure(hexstr(bytes)), 'Message type 5 is reserved; IEEE 1588-2008 defines types 0 to 3 and 8 to 13.');
}
{
  const bytes = header(11, 29);
  bytes.push(...new Array(29).fill(0));
  assert.equal(failure(hexstr(bytes)), 'An Announce message is at least 64 bytes; the declared length is 63.');
}

// ---- Catalog replay.
const kinds = (kind) => record.testCases.filter((one) => one.kind === kind).length;
assert.equal(record.testCases.length, 46, 'catalog case count');
assert.equal(kinds('golden'), 14, 'fourteen golden cases');
assert.equal(kinds('boundary'), 14, 'fourteen boundary cases');
assert.equal(kinds('validation'), 18, 'eighteen validation cases');

const aliases = {
  originText: (r) => r.body.originTimestamp ? r.body.originTimestamp.text : undefined,
  preciseOriginText: (r) => r.body.preciseOriginTimestamp.text,
  receiveText: (r) => r.body.receiveTimestamp.text,
  requestReceiptText: (r) => r.body.requestReceiptTimestamp.text,
  responseOriginText: (r) => r.body.responseOriginTimestamp.text,
  requestingPort: (r) => r.body.requestingPortIdentity.text,
  reservedPort: (r) => r.body.reservedPortIdentity.text,
  targetPort: (r) => r.body.targetPortIdentity.text,
  utcOffset: (r) => r.body.currentUtcOffset,
  gmPriority1: (r) => r.body.grandmasterPriority1,
  gmClockClass: (r) => r.body.grandmasterClockQuality.clockClass,
  gmClockAccuracy: (r) => r.body.grandmasterClockQuality.clockAccuracyText,
  gmLogVariance: (r) => r.body.grandmasterClockQuality.offsetScaledLogVarianceHex + ' (' + r.body.grandmasterClockQuality.offsetScaledLogVariance + ')',
  gmPriority2: (r) => r.body.grandmasterPriority2,
  gmIdentity: (r) => r.body.grandmasterIdentity,
  stepsRemoved: (r) => r.body.stepsRemoved,
  timeSource: (r) => r.body.timeSourceText,
  actionField: (r) => r.body.actionField,
  actionName: (r) => r.body.actionName,
  startingBoundaryHops: (r) => r.body.startingBoundaryHops,
  boundaryHops: (r) => r.body.boundaryHops,
  tlvCount: (r) => r.tlvs.length,
  tlvNames: (r) => r.tlvs.map((t) => t.name).join('|'),
  tlvLengths: (r) => r.tlvs.map((t) => String(t.length)).join('|'),
  tlvValues: (r) => r.tlvs.map((t) => t.valueHex).join('|'),
  warningCount: (r) => r.warnings.length,
  noteCount: (r) => r.notes.length,
};
let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    checked += 1;
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    const got = aliases[key] ? aliases[key](actual) : actual[key];
    assert.equal(got, expected, testCase.name + ' ' + key);
    checked += 1;
  }
}

// ---- Unique slug, name, aliases and tags.
const owners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!owners.has(folded)) owners.set(folded, new Set());
    owners.get(folded).add(tool.slug);
  }
}
for (const key of [record.slug, record.name].concat(record.aliases)) {
  assert.deepEqual(Array.from(owners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(catalog.tools.length, 3162, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2900, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'IT & Networking').length, 85, 'IT & Networking count');

// ---- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"[^>]*rows="4"/.test(html), 'the packet is pasted into a four-row textarea');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/ctrlKey \|\| event\.metaKey/.test(html) && /event\.key === "Enter"/.test(html), 'Ctrl+Enter decodes pasted hex');
assert.ok(!/localStorage|sessionStorage|XMLHttpRequest|fetch\(|sendBeacon/.test(html), 'no storage or network calls');
assert.ok(!/https?:\/\//.test(html), 'no off-site URLs in the page');
assert.ok(!/\son[a-z]+="/.test(html), 'no inline event handlers');
assert.ok(html.includes('00 02 00 2C 00 00 00 00 00 00 00 00 00 02 80 00'), 'the default example is the 2.5 ns Sync');
assert.ok(/color:var\(--bg/.test(html), 'the button label uses the contrast-safe token');

console.log('PTP message decoder: ' + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields, '
  + swept + ' independent random messages and the page contract pass');
