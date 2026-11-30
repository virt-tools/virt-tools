/* Email header trace analyzer: independent date arithmetic, hand-built hop and
   auth-result cases, a seeded date sweep, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'email-header-trace-analyzer';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* email-trace-core:start */';
const endMarker = '/* email-trace-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = EmailTraceCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const analyze = (text) => plain(C.analyze(text));
const failure = (text) => {
  try { C.analyze(text); } catch (error) { return error.message; }
  return null;
};

const project = (result) => ({
  headerCount: result.headerCount,
  receivedCount: result.receivedCount,
  spanSeconds: result.spanSeconds,
  gaps: result.hops.map((hop) => hop.gapSeconds),
  auth: result.authResults.map((header) => header.results.map((r) => r.method + '=' + r.result)),
  authservIds: result.authResults.map((header) => header.authservId),
  warnings: result.warnings.length
});

const HEADERS = {
  example: [
    'Return-Path: <sender@example.com>',
    'Received: from mx.example.net (mx.example.net [192.0.2.25]) by inbox.example.org (Postfix) with ESMTPS id 4A1B2C3D4E for <user@example.org>; Mon, 30 Nov 2026 03:13:07 +0000 (UTC)',
    'Received: from mail.example.com (mail.example.com [192.0.2.10]) by mx.example.net (Postfix) with ESMTPS id 7F3A2; Mon, 30 Nov 2026 03:13:05 +0000 (UTC)',
    'Received: from [127.0.0.1] by mail.example.com with ESMTPSA id 1A2B3C; Mon, 30 Nov 2026 03:12:58 +0000',
    'Authentication-Results: mx.example.net; spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com',
    'From: Sender <sender@example.com>',
    'To: User <user@example.org>',
    'Subject: Example trace',
    'Date: Mon, 30 Nov 2026 03:12:55 +0000',
    'Message-ID: <example-1@example.com>'
  ].join('\n'),
  folded: [
    'Received: from smtp.example.com',
    '\t(helo=smtp.example.com) by mx.example.org with ESMTPS id 9;',
    ' Mon, 30 Nov 2026 03:13:07 -0500',
    'Received: from client.example.net by smtp.example.com; Mon, 30 Nov 2026 03:10:00 -0500'
  ].join('\n'),
  commentSemicolon: [
    'Received: from mx.example (mx.example [203.0.113.9]) by hub.example with ESMTP id x; Mon, 30 Nov 2026 03:13:07 +0000 (envelope-from <a@example.com>; via TLS)',
    'Authentication-Results: mx.example.net 1; spf=pass (sender IP is 203.0.113.9; mailfrom=a.example) smtp.mailfrom=a.example; dkim=pass (1024-bit key; unprotected) header.d=a.example; dmarc=pass header.from=a.example',
    'From: A <a@example.com>'
  ].join('\n'),
  pivot: [
    'Received: from b by c; Tue, 1 Jan 49 00:00:00 +0000',
    'Received: from a by b; Tue, 31 Dec 50 23:59:59 -0500'
  ].join('\n'),
  zones: [
    'Received: from b by c; Mon, 30 Nov 2026 08:43:07 +0530',
    'Received: from a by b; Mon, 30 Nov 2026 03:12:58 Z'
  ].join('\n'),
  leapSecond: [
    'Received: from b by c; Mon, 30 Nov 2026 03:13:60 +0000',
    'Received: from a by b; Mon, 30 Nov 2026 03:13:00 +0000'
  ].join('\n'),
  dashZero: [
    'Received: from b by c; Mon, 30 Nov 2026 03:13:07 -0000',
    'Received: from a by b; Mon, 30 Nov 2026 03:13:05 -0000'
  ].join('\n'),
  negative: [
    'Received: from b by c; Mon, 30 Nov 2026 03:10:00 +0000',
    'Received: from a by b; Mon, 30 Nov 2026 03:12:00 +0000'
  ].join('\n'),
  noDate: 'Received: from b by c',
  prose: 'Just some text\nsecond line',
  noReceived: 'From: a@example.com\nSubject: hi'
};

// ---- Independent date arithmetic: Date.UTC with the RFC 5322 section 4.3
// two-decade pivot, and explicit anchors from the RFCs and hand conversion.
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const UTC_EPOCH = (year, month, day, hour, minute, second, offsetMinutes) => {
  const stamp = new Date(0);
  stamp.setUTCFullYear(year, month - 1, day);
  stamp.setUTCHours(hour, minute, second, 0);
  return stamp.getTime() - offsetMinutes * 60000;
};

// 21 November 1997 09:55:06 -0600 is the date-time example in RFC 5322 section 4.3.
assert.equal(Date.parse('Fri, 21 Nov 1997 09:55:06 -0600'), 880127706000);
assert.equal(C.parseDate('Fri, 21 Nov 1997 09:55:06 -0600').epoch, 880127706000);
assert.equal(C.parseDate('30 Nov 2026 03:13:07 +0000').epoch, 1796008387000);
assert.equal(new Date(1796008387000).toISOString(), '2026-11-30T03:13:07.000Z');
// A named zone must agree with the same instant written as an offset.
assert.equal(C.parseDate('Mon, 30 Nov 2026 03:13:07 EST').epoch,
  UTC_EPOCH(2026, 11, 30, 3, 13, 7, -300));
assert.equal(C.parseDate('Mon, 30 Nov 2026 03:13:07 PDT').epoch,
  UTC_EPOCH(2026, 11, 30, 3, 13, 7, -420));

// ---- Golden traces ---------------------------------------------------------
{
  const result = analyze(HEADERS.example);
  assert.deepEqual(project(result), {
    headerCount: 10, receivedCount: 3, spanSeconds: 9, gaps: [2, 7, null],
    auth: [['spf=pass', 'dkim=pass', 'dmarc=pass']], authservIds: ['mx.example.net'], warnings: 0
  });
  assert.deepEqual(result.hops.map((hop) => [hop.from, hop.by, hop.protocol]),
    [['mx.example.net', 'inbox.example.org', 'ESMTPS'],
      ['mail.example.com', 'mx.example.net', 'ESMTPS'],
      ['[127.0.0.1]', 'mail.example.com', 'ESMTPSA']]);
  assert.deepEqual(result.hops.map((hop) => hop.timestamp),
    ['2026-11-30 03:13:07 UTC', '2026-11-30 03:13:05 UTC', '2026-11-30 03:12:58 UTC']);
  assert.equal(result.hops[0].ip, '192.0.2.25');
  assert.equal(result.hops[2].ip, null);
  assert.equal(result.top.timestamp, '2026-11-30 03:13:07 UTC');
  assert.equal(result.bottom.timestamp, '2026-11-30 03:12:58 UTC');
}

{
  const result = analyze(HEADERS.folded);
  assert.deepEqual(project(result), {
    headerCount: 2, receivedCount: 2, spanSeconds: 187, gaps: [187, null],
    auth: [], authservIds: [], warnings: 0
  });
  assert.equal(result.hops[0].dateText, 'Mon, 30 Nov 2026 03:13:07 -0500');
  assert.equal(result.hops[0].from, 'smtp.example.com');
}

{
  const result = analyze(HEADERS.commentSemicolon);
  assert.deepEqual(project(result), {
    headerCount: 3, receivedCount: 1, spanSeconds: null, gaps: [null],
    auth: [['spf=pass', 'dkim=pass', 'dmarc=pass']], authservIds: ['mx.example.net'], warnings: 0
  });
  assert.equal(result.hops[0].ip, '203.0.113.9');
  assert.equal(result.hops[0].from, 'mx.example');
}

{
  const result = analyze(HEADERS.pivot);
  // 2049-01-01T00:00Z minus 1950-12-31T23:59:59-05:00 (1951-01-01T04:59:59Z).
  assert.equal(result.spanSeconds, 3092670001);
  assert.equal(result.top.timestamp, '2049-01-01 00:00:00 UTC');
  assert.equal(result.bottom.timestamp, '1951-01-01 04:59:59 UTC');
}

{
  const result = analyze(HEADERS.zones);
  assert.equal(result.spanSeconds, 9);
  assert.equal(result.hops[0].timestamp, '2026-11-30 03:13:07 UTC');
  assert.equal(result.hops[1].timestamp, '2026-11-30 03:12:58 UTC');
}

{
  const result = analyze(HEADERS.leapSecond);
  assert.equal(result.spanSeconds, 60);
  assert.equal(result.hops[0].timestamp, '2026-11-30 03:14:00 UTC');
}

{
  const result = analyze(HEADERS.dashZero);
  assert.deepEqual(project(result), {
    headerCount: 2, receivedCount: 2, spanSeconds: 2, gaps: [2, null],
    auth: [], authservIds: [], warnings: 2
  });
  assert.ok(result.warnings.every((w) => /-0000/.test(w)));
}

{
  const result = analyze(HEADERS.negative);
  assert.equal(result.spanSeconds, -120);
  assert.deepEqual(result.hops.map((hop) => hop.gapSeconds), [-120, null]);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0], /stamped earlier/);
  assert.match(result.warnings[1], /span is negative/);
}

{
  const result = analyze('Received: from c by d; Mon, 30 Nov 2026 03:13:07 +0000\n'
    + 'Received: from b by c; some time in the morning\n'
    + 'Received: from a by b; Mon, 30 Nov 2026 03:13:00 +0000');
  assert.deepEqual(result.hops.map((hop) => hop.gapSeconds), [null, null, null]);
  assert.equal(result.spanSeconds, 7);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Hop 2/);
}

{
  const result = analyze(HEADERS.noDate);
  assert.equal(result.hops[0].dateError, 'no date');
  assert.equal(result.spanSeconds, null);
  assert.equal(result.warnings.length, 1);
}

// ---- Date parser refusals --------------------------------------------------
assert.equal(C.parseDate('Mon, 31 Feb 2026 10:00:00 +0000').error, 'day out of range');
assert.equal(C.parseDate('Mon, 30 Nov 2026 24:00:00 +0000').error, 'hour out of range');
assert.equal(C.parseDate('Mon, 30 Nov 2026 10:60:00 +0000').error, 'minute out of range');
assert.equal(C.parseDate('Mon, 30 Nov 2026 10:00:61 +0000').error, 'second out of range');
assert.equal(C.parseDate('Mon, 30 Nov 2026 10:00:00 +2400').error, 'unknown time zone +2400');
assert.equal(C.parseDate('Mon, 30 Nov 2026 10:00:00 J').error, 'unknown time zone J');
assert.equal(C.parseDate('Mon, 30 Foo 2026 10:00:00 +0000').error, 'unknown month Foo');
assert.equal(C.parseDate('').error, 'no date');

// ---- Duration formatting ---------------------------------------------------
{
  const expected = [[0, '0 s'], [45, '45 s'], [-45, '-45 s'], [59, '59 s'], [60, '1 m'],
    [61, '1 m 1 s'], [120, '2 m'], [3599, '59 m 59 s'], [3600, '1 h'], [3660, '1 h 1 m'],
    [86400, '1 d'], [90000, '1 d 1 h'], [-7200, '-2 h']];
  for (const [seconds, text] of expected) assert.equal(C.formatDuration(seconds), text, String(seconds));
}

// ---- Seeded sweep: 3,000 numeric-zone dates against Date.UTC --------------
{
  let state = 20261130;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const offsets = [-720, -600, -480, -300, -240, 0, 60, 120, 330, 345, 480, 540, 600, 720];
  const dayName = (ms) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms).getUTCDay()];
  let checked = 0;
  for (let i = 0; i < 3000; i += 1) {
    const year = 1980 + Math.floor(random() * 91);
    const month = 1 + Math.floor(random() * 12);
    const day = 1 + Math.floor(random() * new Date(Date.UTC(year, month, 0)).getUTCDate());
    const hour = Math.floor(random() * 24);
    const minute = Math.floor(random() * 60);
    const second = Math.floor(random() * 61);
    const offset = offsets[Math.floor(random() * offsets.length)];
    const absolute = Math.abs(offset);
    const zone = (offset < 0 ? '-' : '+') + String(Math.floor(absolute / 60)).padStart(2, '0')
      + String(absolute % 60).padStart(2, '0');
    const text = dayName(Date.UTC(year, month - 1, day)) + ', ' + day + ' ' + MONTH_NAMES[month - 1]
      + ' ' + year + ' ' + String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0')
      + ':' + String(second).padStart(2, '0') + ' ' + zone;
    const expected = UTC_EPOCH(year, month, day, hour, minute, second === 60 ? 59 : second, offset) + (second === 60 ? 1000 : 0);
    const parsed = C.parseDate(text);
    assert.equal(parsed.error, undefined, text);
    assert.equal(parsed.epoch, expected, text);
    assert.equal(C.formatUtc(parsed.epoch), new Date(expected).toISOString().slice(0, 19).replace('T', ' ') + ' UTC', text);
    checked += 1;
  }
  assert.equal(checked, 3000);
}

// ---- Header cap and input guards ------------------------------------------
{
  const lines = [];
  for (let i = 0; i < 205; i += 1) {
    lines.push('Received: from h' + i + ' by m' + i + '; Mon, 30 Nov 2026 03:' + String(10 + (i % 40)).padStart(2, '0') + ':00 +0000');
  }
  const result = analyze(lines.join('\n'));
  assert.equal(result.receivedCount, 205);
  assert.equal(result.hops.length, C.MAX_HEADERS);
  assert.ok(result.warnings.some((w) => /Only the first 200/.test(w)));
}
assert.match(failure('Received: from a by b; ' + 'x'.repeat(200001)), /too large/);
assert.equal(failure(''), 'Paste the message headers to analyze.');
assert.equal(failure('\n  \n'), 'Paste the message headers to analyze.');
assert.equal(failure(HEADERS.prose),
  'That text does not look like message headers. Paste the raw header block, one Field: value per line.');
assert.equal(failure(HEADERS.noReceived),
  'No Received header was found. Paste the complete header block, including the lines that begin with Received:.');

// ---- Determinism -----------------------------------------------------------
assert.deepEqual(analyze(HEADERS.example), analyze(HEADERS.example));

// ---- Catalog replay --------------------------------------------------------
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.listed, true, 'the tool is listed');
assert.equal(record.category, 'Security');
assert.equal(record.risk, 'low');
assert.ok(Array.isArray(record.sources) && record.sources.length >= 2, 'sources present');
for (const source of record.sources) assert.match(source.url, /^https:\/\//);
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.headers), testCase.expectedError, testCase.name);
    continue;
  }
  const result = analyze(testCase.input.headers);
  assert.deepEqual(project(result), testCase.expected, testCase.name);
}
assert.ok(record.testCases.length >= 12, 'catalog carries the case set');
const meta = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-meta', slug + '.json'), 'utf8'));
assert.equal(meta.testCaseCount, record.testCases.length);

// ---- Page contract ---------------------------------------------------------
assert.ok(/<textarea id="trace-input"/.test(html), 'textarea present');
assert.ok(/<button type="button" class="primary" id="analyze">Analyze<\/button>/.test(html), 'analyze button');
assert.ok(/<div id="site-header"><\/div>/.test(html), 'shared header slot');
const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map((match) => match[1]);
for (const attrs of scripts) {
  const src = /src="([^"]+)"/.exec(attrs);
  if (src) assert.ok(/^\/assets\//.test(src[1]), 'only local assets: ' + src[1]);
}
assert.ok(!/https?:\/\//.test(html.replace(/<meta name="description"[^>]*>/, '')), 'no external references');
for (const banned of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'document.cookie']) {
  assert.ok(!html.includes(banned), 'page avoids ' + banned);
}
assert.ok(/Everything is analyzed in your browser; nothing is sent or stored\./.test(html), 'privacy note');

console.log('email-header-trace-analyzer: all checks passed (' + record.testCases.length + ' catalog cases)');
