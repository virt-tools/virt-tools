/* TACACS+ packet decoder: the RFC 8907 header and body layouts, the three
   packet types in both directions, the parser refusals, the catalog replay and
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'tacacs-plus-packet-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tacacs-plus-core:start */';
const endMarker = '/* tacacs-plus-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TacacsPlusCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (text) => plain(C.decode(text));
const failure = (text) => {
  try { run(text); } catch (error) { return error.message; }
  return null;
};
const hexstr = (bytes) => bytes.map((b) => (b < 16 ? '0' : '') + b.toString(16)).join(' ');
const ascii = (text) => Array.from(text, (ch) => ch.charCodeAt(0));

// The packet builder below is written from RFC 8907 section 4.1 and sections
// 5.1 to 7.2, not from the page: a header of version, type, seq, flags, a
// four-octet session ID and a four-octet body length, then the type's body.
const header = (type, seq, flags, session, body, declared = null) => [0xc0, type, seq, flags]
  .concat([(session >>> 24) & 0xff, (session >>> 16) & 0xff, (session >>> 8) & 0xff, session & 0xff])
  .concat([((declared === null ? body.length : declared) >>> 24) & 0xff,
    ((declared === null ? body.length : declared) >>> 16) & 0xff,
    ((declared === null ? body.length : declared) >>> 8) & 0xff,
    (declared === null ? body.length : declared) & 0xff])
  .concat(body);
const u16 = (value) => [(value >> 8) & 0xff, value & 0xff];
const startBody = ({ action = 1, priv = 1, authenType = 1, service = 1, user = '', port = '', rem = '', data = [] } = {}) =>
  [action, priv, authenType, service].concat(u16(user.length), u16(port.length), u16(rem.length), u16(data.length),
    ascii(user), ascii(port), ascii(rem), data);
const continueBody = ({ msg = '', data = [], flags = 0 } = {}) =>
  u16(msg.length).concat(u16(data.length), [flags], ascii(msg), data);
const authReplyBody = ({ status = 1, flags = 0, msg = '', data = [] } = {}) =>
  [status, flags].concat(u16(msg.length), u16(data.length), ascii(msg), data);
const requestBody = (accounting, { flags = 0, method = 1, priv = 1, authenType = 1, service = 1, user = '', port = '', rem = '', args = [] }) => {
  const fields = accounting ? [flags, method, priv, authenType, service] : [method, priv, authenType, service];
  return fields.concat([user.length, port.length, rem.length, args.length], args.map((arg) => arg.length),
    ascii(user), ascii(port), ascii(rem), args.reduce((all, arg) => all.concat(ascii(arg)), []));
};
const authorReplyBody = ({ status = 1, msg = '', data = [], args = [] } = {}) =>
  [status, args.length].concat(u16(msg.length), u16(data.length), args.map((arg) => arg.length),
    ascii(msg), data, args.reduce((all, arg) => all.concat(ascii(arg)), []));
const acctReplyBody = ({ status = 1, msg = '', data = [] } = {}) =>
  u16(msg.length).concat(u16(data.length), [status], ascii(msg), data);
const packet = (type, seq, flags, session, body) => header(type, seq, flags, session, body);

// ---- Constants and value tables.
assert.equal(C.HEADER_BYTES, 12);
assert.equal(C.MAX_BODY, 65536);
assert.equal(C.MAX_BYTES, 262144);
assert.equal(Object.keys(C.TYPES).length, 3, 'three packet types');
assert.equal(Object.keys(C.ACTIONS).length, 3, 'three authentication actions');
assert.equal(Object.keys(C.AUTHEN_TYPES).length, 6, 'six authentication types');
assert.equal(Object.keys(C.SERVICES).length, 9, 'nine services');
assert.equal(Object.keys(C.METHODS).length, 11, 'eleven authentication methods');
assert.equal(Object.keys(C.AUTHEN_STATUS).length, 8, 'eight authentication statuses');
assert.equal(Object.keys(C.AUTHOR_STATUS).length, 5, 'five authorization statuses');
assert.equal(Object.keys(C.ACCT_STATUS).length, 3, 'three accounting statuses');
assert.equal(Object.keys(C.ACCT_FLAGS).length, 7, 'seven accounting flag combinations');
assert.equal(C.DEFAULT_HEX.split(/\s+/).length, 42, 'the sample is a 42-byte packet');
const sample = run(C.DEFAULT_HEX);
assert.equal(sample.headline, 'Authentication START, seq 1');
assert.equal(sample.declaredLength, 30);
assert.deepEqual(sample.warnings, [], 'the sample is a well-formed packet');
assert.equal(sample.values.user, 'admin');
assert.equal(sample.values.rem_addr, '10.0.0.7');

// ---- Every body layout, both directions, byte counts from the RFC.
const SESSION = 0x00a1b2c3;
const startPacket = (options) => hexstr(packet(1, 1, 1, SESSION, startBody(options)));
const startResult = run(startPacket({ user: 'admin', port: 'tty10', rem: '10.0.0.7' }));
assert.equal(startResult.bodyType, 'authentication START');
assert.equal(startResult.direction, 'Client request');
assert.equal(startResult.bodyFieldCount, 8, 'eight START fields');
assert.deepEqual(startResult.fields.map((field) => field.key),
  ['action', 'priv_lvl', 'authen_type', 'authen_service', 'user', 'port', 'rem_addr', 'data']);
assert.deepEqual(startResult.fields.map((field) => field.bytes), [1, 1, 1, 1, 5, 5, 8, 0]);
assert.equal(startResult.values.action, 'Login');
assert.equal(startResult.values.authen_type, 'ASCII');
assert.equal(startResult.values.authen_service, 'Login');
assert.deepEqual(startResult.summary[1], ['Type', '0x01 - Authentication']);
assert.equal(startResult.sessionIdHex, '0x00a1b2c3');

const continueResult = run(hexstr(packet(1, 5, 1, SESSION, continueBody({ msg: 'hunter2', flags: 1 }))));
assert.equal(continueResult.bodyType, 'authentication CONTINUE');
assert.equal(continueResult.values.user_msg, 'hunter2');
assert.equal(continueResult.values.flags, '0x01');
assert.equal(continueResult.declaredLength, 12);

const replyResult = run(hexstr(packet(1, 2, 1, SESSION, authReplyBody({ status: 1, msg: 'Welcome' }))));
assert.equal(replyResult.bodyType, 'authentication REPLY');
assert.equal(replyResult.direction, 'Server reply');
assert.equal(replyResult.values.status, 'Pass');
assert.equal(replyResult.values.server_msg, 'Welcome');
assert.equal(replyResult.values.reply_flags, '0x00');

const authorRequest = run(hexstr(packet(2, 1, 1, SESSION,
  requestBody(false, { method: 6, priv: 15, user: 'admin', port: 'tty0', rem: '10.0.0.9', args: ['service=shell', 'cmd*show'] }))));
assert.equal(authorRequest.bodyType, 'authorization REQUEST');
assert.equal(authorRequest.values.authen_method, 'TACACS+');
assert.equal(authorRequest.values.arg_cnt, '2');
assert.equal(authorRequest.values.arg1, 'service=shell');
assert.equal(authorRequest.values.arg2, 'cmd*show');
const authorArguments = authorRequest.fields.filter((field) => /^arg\d$/.test(field.key));
assert.equal(authorArguments.length, 2, 'both arguments are listed');
assert.ok(authorArguments[0].value.includes('(mandatory)'), 'an = argument is mandatory');
assert.ok(authorArguments[1].value.includes('(optional)'), 'a * argument is optional');

const authorReply = run(hexstr(packet(2, 2, 1, SESSION, authorReplyBody({ status: 1, msg: 'ok', args: ['priv-lvl=15'] }))));
assert.equal(authorReply.bodyType, 'authorization REPLY');
assert.equal(authorReply.values.status, 'Pass, add the reply arguments');
assert.equal(authorReply.values.arg1, 'priv-lvl=15');
assert.equal(authorReply.declaredLength, 20);

const acctRequest = run(hexstr(packet(3, 1, 1, SESSION,
  requestBody(true, { flags: 2, method: 6, priv: 15, user: 'admin', port: 'tty1', rem: '10.0.0.11', args: ['task_id=42'] }))));
assert.equal(acctRequest.bodyType, 'accounting REQUEST');
assert.equal(acctRequest.values.acct_flags, 'Start');
assert.equal(acctRequest.values.arg1, 'task_id=42');

const acctReply = run(hexstr(packet(3, 2, 1, SESSION, acctReplyBody({ status: 1 }))));
assert.equal(acctReply.bodyType, 'accounting REPLY');
assert.equal(acctReply.values.status, 'Success');
assert.equal(acctReply.declaredLength, 5);

// The accounting flag table in section 7.2, both valid and invalid rows.
const acctFlagText = (value) => run(hexstr(packet(3, 1, 1, SESSION, [value, 6, 15, 1, 1, 0, 0, 0, 0]))).values.acct_flags;
assert.deepEqual([2, 4, 6, 8, 10, 12, 14].map(acctFlagText),
  ['Start', 'Stop', 'Invalid', 'Watchdog, no update', 'Watchdog, with update', 'Invalid', 'Invalid']);
assert.ok(run(hexstr(packet(3, 1, 1, SESSION, [6, 6, 15, 1, 1, 0, 0, 0, 0]))).warnings.join(' ').includes('invalid combination'));

// Status words for every value each reply defines.
AUTH = { 1: 'Pass', 2: 'Fail', 3: 'Get data', 4: 'Get user', 5: 'Get password', 6: 'Restart', 7: 'Error', 33: 'Follow' };
for (const [code, word] of Object.entries(AUTH)) {
  assert.equal(run(hexstr(packet(1, 2, 1, SESSION, authReplyBody({ status: Number(code) })))).values.status, word);
}
for (const [code, word] of Object.entries({ 1: 'Pass, add the reply arguments', 2: 'Pass, replace the request arguments', 16: 'Fail', 17: 'Error', 33: 'Follow' })) {
  assert.equal(run(hexstr(packet(2, 2, 1, SESSION, authorReplyBody({ status: Number(code) })))).values.status, word);
}
for (const [code, word] of Object.entries({ 1: 'Success', 2: 'Error', 33: 'Follow' })) {
  assert.equal(run(hexstr(packet(3, 2, 1, SESSION, acctReplyBody({ status: Number(code) })))).values.status, word);
}

// ---- A deterministic sweep: every body layout with varying text lengths,
// both sequence parities, obfuscated and clear bodies.
let seed = 7654321;
const next = (limit) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % limit;
};
const word = 'abcdefghijklmnopqrstuvwxyz0123456789 ._-';
const text = (max) => Array.from({ length: next(max + 1) }, () => word[next(word.length)]).join('');
let swept = 0;
for (let round = 0; round < 90; round += 1) {
  const kind = round % 7;
  const flags = next(2);
  const session = next(0x7fffffff);
  const user = text(6);
  const port = text(5);
  const rem = text(8);
  let type;
  let seq;
  let body;
  if (kind === 0) {
    type = 1; seq = 1;
    body = startBody({ action: [1, 2, 4][next(3)], priv: next(16), authenType: [0, 1, 2, 3, 5, 6][next(6)],
      service: [0, 1, 2, 3, 5, 6, 7, 8, 9][next(9)], user, port, rem, data: ascii(text(4)) });
  } else if (kind === 1) {
    type = 1; seq = 3 + 2 * next(3);
    body = continueBody({ msg: text(10), data: ascii(text(3)), flags: next(2) });
  } else if (kind === 2) {
    type = 1; seq = 2 + 2 * next(3);
    body = authReplyBody({ status: [1, 2, 3, 4, 5, 6, 7, 33][next(8)], flags: next(2), msg: text(12), data: ascii(text(2)) });
  } else if (kind === 3) {
    type = 2; seq = 1 + 2 * next(3);
    body = requestBody(false, { method: [0, 1, 5, 6, 16][next(5)], priv: next(16), user, port, rem,
      args: Array.from({ length: next(4) }, () => text(12)) });
  } else if (kind === 4) {
    type = 2; seq = 2 + 2 * next(3);
    body = authorReplyBody({ status: [1, 2, 16, 17, 33][next(5)], msg: text(12), data: ascii(text(2)),
      args: Array.from({ length: next(4) }, () => text(12)) });
  } else if (kind === 5) {
    type = 3; seq = 1 + 2 * next(3);
    body = requestBody(true, { flags: [2, 4, 8, 10][next(4)], method: [0, 1, 5, 6][next(4)], priv: next(16),
      user, port, rem, args: Array.from({ length: next(4) }, () => text(12)) });
  } else {
    type = 3; seq = 2 + 2 * next(3);
    body = acctReplyBody({ status: [1, 2, 33][next(3)], msg: text(12), data: ascii(text(2)) });
  }
  const result = run(hexstr(packet(type, seq, flags, session, body)));
  assert.equal(result.type, type);
  assert.equal(result.seqNo, seq);
  assert.equal(result.declaredLength, body.length);
  assert.equal(result.encrypted, (flags & 1) === 0);
  assert.equal(result.sessionIdHex, '0x' + session.toString(16).padStart(8, '0'));
  if (result.encrypted) {
    assert.equal(result.bodyFieldCount, 0, 'an obfuscated body is not read');
    assert.equal(result.fields.length, 0);
  } else {
    assert.ok(result.bodyFieldCount > 0, 'a clear body is read');
    if ([0, 3, 5].includes(kind)) assert.equal(result.values.user, user, 'the user field round-trips');
    else assert.equal(result.values.user, undefined, 'only requests carry a user field');
  }
  swept += 1;
}
assert.equal(swept, 90);

// ---- Boundaries.
const emptyStart = run(startPacket({}));
assert.deepEqual([emptyStart.values.user, emptyStart.values.port, emptyStart.values.rem_addr, emptyStart.values.data],
  ['', '', '', ''], 'zero lengths leave the fields empty');
assert.equal(emptyStart.declaredLength, 12, 'an all-empty START body is twelve bytes');
const longArg = 'k' + 'x'.repeat(252) + '=y';
assert.equal(longArg.length, 255, 'the argument is at the 255-byte maximum');
const longArgResult = run(hexstr(packet(2, 1, 1, SESSION, requestBody(false, { user: 'a', args: [longArg] }))));
assert.equal(longArgResult.declaredLength, 265);
assert.equal(longArgResult.values.arg1, longArg);
const padded = header(1, 1, 1, SESSION, startBody({ user: 'admin', port: 'tty10', rem: '10.0.0.7' }).concat([0x99, 0x99]), 30);
const paddedResult = run(hexstr(padded));
assert.equal(paddedResult.lengthText, '30 bytes declared, 32 pasted');
assert.deepEqual(paddedResult.warnings, ['2 bytes follow the declared body and were ignored; a TCP capture can carry the next packet.']);
const minorOne = hexstr([0xc1].concat(packet(1, 1, 5, SESSION, startBody({ user: 'admin' })).slice(1)));
const minorResult = run(minorOne);
assert.equal(minorResult.versionMinor, 1);
assert.equal(minorResult.encrypted, false);
assert.ok(minorResult.notes.join(' ').includes('single-connection flag'), 'the single-connect flag is named');
const binaryData = run(hexstr(packet(1, 1, 1, SESSION, startBody({ user: 'admin', data: [0x00, 0xff] }))));
assert.equal(binaryData.values.data, '00 ff', 'non-printable data is shown as hex');
assert.ok(binaryData.warnings.join(' ').includes('outside printable ASCII'));
const brokenArg = run(hexstr(packet(2, 1, 1, SESSION, requestBody(false, { args: ['novalue'] }))));
assert.ok(brokenArg.warnings.join(' ').includes('no = or * separator'), 'an argument without a separator is flagged');
const unknownStatus = run(hexstr(packet(1, 2, 1, SESSION, authReplyBody({ status: 9 }))));
assert.equal(unknownStatus.values.status, 'Unlisted value');
assert.ok(unknownStatus.notes.join(' ').includes('section 5.2'));

// ---- Refusals.
assert.equal(failure(''), 'Paste the hex bytes of a TACACS+ packet, such as c0 01 01 01.');
assert.equal(failure('   '), 'Paste the hex bytes of a TACACS+ packet, such as c0 01 01 01.');
assert.equal(failure('c0 01 zz 01'), '"zz" is not a hex byte.');
assert.equal(failure('c0 1 01 01'), '"1" has an odd number of hex digits.');
assert.equal(failure('c0 01 01 01 00 00 00 01 00 00 00'), 'A TACACS+ packet starts with a 12-byte header; 11 were pasted.');
assert.equal(failure('d0 01 01 01 00 00 00 01 00 00 00 00'),
  'The version byte 0xd0 has major version 13; TACACS+ carries major version 0xc (RFC 8907 section 4.1).');
assert.equal(failure('c0 04 01 01 00 00 00 01 00 00 00 00'),
  'Type 4 is not authentication, authorization or accounting; RFC 8907 section 4.1 defines 0x01 to 0x03.');
assert.equal(failure('c0 01 00 01 00 00 00 01 00 00 00 00'),
  'Sequence number 0 is not valid; the first packet in a session is 1 (RFC 8907 section 4.1).');
assert.equal(failure('c0 01 01 01 00 00 00 01 00 00 00 1e 01 01'),
  'The header declares a 30-byte body, but only 2 bytes follow the header.');
assert.equal(failure('c0 01 01 01 00 00 00 01 00 01 00 01'),
  'The header declares a 65537-byte body, above the 65,536-byte maximum RFC 8907 section 4.1 recommends.');
assert.equal(failure('c0 01 01 01 00 00 00 01 00 00 00 00'),
  'The header declares an empty body, which no packet type allows.');
assert.equal(failure('c0 01 01 01 00 00 00 01 00 00 00 05 01 01 01 01 00'),
  'The body is 5 bytes, but an authentication START needs at least 12.');
assert.equal(failure(hexstr(packet(1, 1, 1, SESSION, [1, 1, 1, 1].concat(u16(9), u16(0), u16(0), u16(0), ascii('abcde'))))),
  'The declared user length runs past the end of the 17-byte body.');
assert.equal(failure(hexstr(packet(1, 2, 1, SESSION, [1, 0, 0, 10]))),
  'The body is 4 bytes, but an authentication REPLY needs at least 6.');
assert.equal(failure(hexstr(packet(3, 2, 1, SESSION, [0, 4, 0, 0]))),
  'The body is 4 bytes, but an accounting REPLY needs at least 5.');
// One byte past the last declared field is still refused: every byte is accounted for.
assert.equal(failure(hexstr(packet(1, 1, 1, SESSION, startBody({ user: 'abcde' }).concat([0x41])))),
  '1 byte remains after the last declared field of the authentication START.');

// ---- The catalog record and its cases agree with the core.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).length;
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
  'every listed tool record has a page');
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.name, 'TACACS+ Packet Decoder');
assert.equal(record.category, 'Networking');
assert.equal(record.subcategory, 'Reference');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.ok(record.method.includes('RFC 8907'), 'method names the packet layout');
assert.ok(record.method.includes('sequence number'), 'method names the direction rule');
assert.ok(record.method.includes('browser'), 'method documents local execution');
assert.ok(record.description.length > 80, 'description is descriptive');
assert.equal(record.sources.length, 1, 'the RFC is cited once');
assert.ok(/^https:\/\//.test(record.sources[0].url), 'the source carries a fetched URL');
assert.ok(record.sources[0].title.includes('RFC 8907'));
const kinds = (kind) => record.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(record.testCases.length, 24, 'catalog case count');
assert.equal(kinds('golden'), 8, 'eight golden cases');
assert.equal(kinds('boundary'), 4, 'four boundary cases');
assert.equal(kinds('validation'), 12, 'twelve validation cases');

let checked = 0;
for (const testCase of record.testCases) {
  const text = testCase.input.hex;
  if (testCase.kind === 'validation') {
    assert.equal(failure(text), testCase.expectedError, testCase.name);
    continue;
  }
  const actual = run(text);
  for (const [key, expected] of Object.entries(testCase.expected)) {
    if (key === 'values') {
      for (const [field, value] of Object.entries(expected)) {
        assert.equal(actual.values[field], value, testCase.name + ' ' + field);
        checked += 1;
      }
    } else {
      assert.equal(actual[key], expected, testCase.name + ' ' + key);
      checked += 1;
    }
  }
}
assert.ok(checked > 90, 'the catalog cases pin many fields');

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
for (const tag of ['networking', 'tacacs', 'aaa', 'packet-analysis']) {
  assert.ok(record.tags.includes(tag), 'new tag present: ' + tag);
}
assert.equal(catalog.tools.length, 3146, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2884, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Networking').length, 84, 'Networking count');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 4, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
assert.ok(/<label for="hex">/.test(html), 'the byte field has a label');
assert.ok(/<textarea id="hex"/.test(html), 'the packet is pasted into a textarea');
assert.ok(/rows="4"/.test(html), 'the textarea starts at four rows');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/pre-wrap/.test(html), 'the pasted bytes wrap instead of clipping');
assert.equal((html.match(/<textarea/g) || []).length, 1, 'one textarea');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('tacacs+ packet decoder: RFC 8907 header and 7 body layouts, ' + swept + ' swept packets, '
  + record.testCases.length + ' catalog cases, ' + checked + ' replayed fields and the page contract pass');
