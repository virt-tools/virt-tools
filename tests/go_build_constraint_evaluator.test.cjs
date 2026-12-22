/* Go build constraint evaluator: catalog replay of 40 cases, an independent
   reference evaluator (shunting-yard parser + direct legacy clauses), the Go
   1.27.5 toolchain fixture (130 evaluated headers), the official
   go/build/constraint parse, string and error vectors, a grid, a seeded sweep,
   the page's offline contract and the catalog record. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'go-build-constraint-evaluator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* gbc-core:start */';
const endMarker = '/* gbc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = GoConstraintCore;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const evaluate = (input) => plain(C.evaluate(input));
const failure = (input) => {
  try { evaluate(input); } catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.deepEqual(plain(Object.keys(C)).sort(), ['DEFAULTS', 'PORTS', 'evaluate']);
assert.deepEqual(plain(C.DEFAULTS), {
  constraint: '//go:build linux && amd64', goos: 'linux', goarch: 'amd64',
  goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '',
});
assert.deepEqual(plain(C.PORTS), {
  aix: ['ppc64'],
  android: ['386', 'amd64', 'arm', 'arm64'],
  darwin: ['amd64', 'arm64'],
  dragonfly: ['amd64'],
  freebsd: ['386', 'amd64', 'arm'],
  illumos: ['amd64'],
  ios: ['arm64'],
  js: ['wasm'],
  linux: ['386', 'amd64', 'arm', 'arm64', 'loong64', 'mips', 'mipsle', 'mips64', 'mips64le', 'ppc64', 'ppc64le', 'riscv64', 's390x'],
  netbsd: ['386', 'amd64', 'arm'],
  openbsd: ['386', 'amd64', 'arm', 'arm64'],
  plan9: ['386', 'amd64', 'arm'],
  solaris: ['amd64'],
  wasip1: ['wasm'],
  windows: ['386', 'amd64', 'arm', 'arm64'],
});
assert.equal(Object.keys(C.PORTS).length, 15, '15 documented GOOS values');
assert.equal(Object.values(C.PORTS).reduce((sum, list) => sum + list.length, 0), 43, '43 documented ports');

// ---- Independent reference implementation.
const UNIX_OS = ['aix', 'android', 'darwin', 'dragonfly', 'freebsd', 'hurd', 'illumos', 'ios', 'linux', 'netbsd', 'openbsd', 'solaris'];
function envFromInput(input) {
  return {
    goos: input.goos, goarch: input.goarch, minor: Number(String(input.goVersion).split('.')[1]),
    compiler: input.compiler, cgo: input.cgo === 'on',
    custom: new Set(String(input.tags || '').replace(/,/g, ' ').split(/\s+/).filter(Boolean)),
  };
}
function refTagOk(name, env) {
  if (name === 'cgo' && env.cgo) return true;
  if (name === env.goos || name === env.goarch || name === env.compiler) return true;
  if (env.goos === 'android' && name === 'linux') return true;
  if (env.goos === 'illumos' && name === 'solaris') return true;
  if (env.goos === 'ios' && name === 'darwin') return true;
  if (name === 'unix' && UNIX_OS.includes(env.goos)) return true;
  const lookup = name === 'boringcrypto' ? 'goexperiment.boringcrypto' : name;
  if (env.custom.has(lookup)) return true;
  const m = /^go1\.(\d+)$/.exec(lookup);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= env.minor) return true;
  return false;
}
function refTokens(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t') { i += 1; continue; }
    if ('()!'.includes(ch)) { tokens.push(ch); i += 1; continue; }
    if (ch === '&' || ch === '|') { tokens.push(ch + ch); i += 2; continue; }
    let j = i;
    while (j < text.length) {
      const c = String.fromCodePoint(text.codePointAt(j));
      if (/[\p{L}\p{Nd}_.]/u.test(c)) j += c.length; else break;
    }
    if (j === i) throw new Error('bad token');
    tokens.push(text.slice(i, j));
    i = j;
  }
  return tokens;
}
function refRpn(tokens) {
  const prec = { '||': 1, '&&': 2, '!': 3 };
  const out = [];
  const ops = [];
  for (const t of tokens) {
    if (t === '!' || t === '&&' || t === '||') {
      while (ops.length && ops[ops.length - 1] !== '(' && prec[ops[ops.length - 1]] >= prec[t]) out.push(ops.pop());
      ops.push(t);
    } else if (t === '(') {
      ops.push(t);
    } else if (t === ')') {
      while (ops.length && ops[ops.length - 1] !== '(') out.push(ops.pop());
      assert.equal(ops.pop(), '(', 'balanced parentheses');
    } else {
      out.push(t);
    }
  }
  while (ops.length) out.push(ops.pop());
  return out;
}
function refEvalRpn(rpn, tagFn) {
  const stack = [];
  for (const t of rpn) {
    if (t === '!') stack.push(!stack.pop());
    else if (t === '&&') { const b = stack.pop(); const a = stack.pop(); stack.push(a && b); }
    else if (t === '||') { const b = stack.pop(); const a = stack.pop(); stack.push(a || b); }
    else stack.push(tagFn(t));
  }
  assert.equal(stack.length, 1, 'one result on the stack');
  return stack[0];
}
function refLegacy(text, tagFn) {
  const trimmed = String(text).trim();
  const clauses = trimmed === '' ? [] : trimmed.split(/\s+/u);
  if (!clauses.length) return tagFn('ignore');
  return clauses.some((clause) => clause.split(',').every((lit) => {
    if (lit.startsWith('!!') || lit === '!') return tagFn('ignore');
    const neg = lit.startsWith('!');
    const name = neg ? lit.slice(1) : lit;
    const ok = /^[\p{L}\p{Nd}_.]+$/u.test(name) ? tagFn(name) : tagFn('ignore');
    return neg ? !ok : ok;
  }));
}
function refEvaluate(constraint, input) {
  const env = envFromInput(input);
  const tagFn = (name) => refTagOk(name, env);
  const lines = String(constraint).replace(/\r\n?/g, '\n').split('\n');
  let goLine = null;
  const plus = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') continue;
    if (!line.startsWith('//')) break;
    if (/^\/\/go:build(?:\s|$)/.test(line)) {
      const m = /^\/\/go:build(?:\s+(.*))?$/.exec(line);
      goLine = (m[1] || '').trim();
    } else {
      const pm = /^\/\/\s*\+build(?:\s+(.*))?$/.exec(line);
      if (pm) plus.push((pm[1] || '').trim());
    }
  }
  if (goLine !== null) return refEvalRpn(refRpn(refTokens(goLine)), tagFn);
  if (plus.length) return plus.every((text) => refLegacy(text, tagFn));
  return true;
}

// ---- Defaults and the basic verdict.
const base = evaluate({});
assert.equal(base.included, true);
assert.equal(base.active, 'go:build');
assert.deepEqual(base.lines, { goBuild: 1, plusBuild: 0 });
assert.equal(base.normalized, 'linux && amd64');
assert.deepEqual(base.tagResults, [
  { tag: 'amd64', satisfied: true, reason: 'GOARCH' },
  { tag: 'linux', satisfied: true, reason: 'GOOS' },
]);
assert.deepEqual(base.warnings, []);
assert.deepEqual(base.tags, []);
assert.equal(evaluate({ constraint: '//go:build linux && amd64', goos: 'windows' }).included, false);

// ---- Official go/build/constraint vectors: String() normalization.
const NORMALIZE = [
  ['//go:build x', 'x'], ['//go:build x&&y', 'x && y'], ['//go:build x||y', 'x || y'],
  ['//go:build (x)', 'x'], ['//go:build x||y&&z', 'x || (y && z)'],
  ['//go:build x&&y||z', '(x && y) || z'], ['//go:build x&&(y||z)', 'x && (y || z)'],
  ['//go:build (x||y)&&z', '(x || y) && z'], ['//go:build !(x&&y)', '!(x && y)'],
  ['//go:build !abc', '!abc'], ['//go:build !(abc && def)', '!(abc && def)'],
  ['//go:build abc && (def || ghi)', 'abc && (def || ghi)'],
  ['//go:build (abc && def) || ghi', '(abc && def) || ghi'], ['//go:build !(!x)', 'x'],
  ['//go:build !(!(!x))', '!x'], ['//go:build α && β.γ_1', 'α && β.γ_1'],
];
for (const [constraint, want] of NORMALIZE) {
  assert.equal(evaluate({ constraint }).normalized, want, 'normalized ' + constraint);
}
// Legacy +build parsing vectors from go/build/constraint/expr_test.go.
const LEGACY_NORMALIZE = [
  ['// +build x', 'x'], ['// +build x,y', 'x && y'], ['// +build x y', 'x || y'],
  ['// +build x y,z', 'x || (y && z)'], ['// +build x,y z', '(x && y) || z'],
  ['// +build x,!y !z', '(x && !y) || !z'], ['// +build !! x', 'ignore || x'],
  ['// +build !!x', 'ignore'], ['// +build !x', '!x'], ['// +build !', 'ignore'],
  ['//+build', 'ignore'], ['//+build x y', 'x || y'],
];
for (const [constraint, want] of LEGACY_NORMALIZE) {
  assert.equal(evaluate({ constraint }).normalized, want, 'legacy normalized ' + constraint);
}

// ---- Official parse error vectors.
const ERRORS = [
  ['//go:build x && ', 'parsing //go:build line: unexpected end of expression'],
  ['//go:build x && (', 'parsing //go:build line: missing close paren'],
  ['//go:build x && ||', 'parsing //go:build line: unexpected token ||'],
  ['//go:build x && !', 'parsing //go:build line: unexpected end of expression'],
  ['//go:build x && !!', 'parsing //go:build line: double negation not allowed'],
  ['//go:build x !', 'parsing //go:build line: unexpected token !'],
  ['//go:build x && (y', 'parsing //go:build line: missing close paren'],
  ['//go:build x~', 'parsing //go:build line: invalid syntax at ~'],
  ['//go:build x &', 'parsing //go:build line: invalid syntax at &'],
  ['//go:build x &y', 'parsing //go:build line: invalid syntax at &'],
  ['//go:build αx²', 'parsing //go:build line: invalid syntax at ²'],
  ['//go:build', 'parsing //go:build line: unexpected end of expression'],
  ['//go:build x\n//go:build y', 'multiple //go:build comments'],
  ['//go:build ' + 'a' + '&&a'.repeat(1000), 'parsing //go:build line: build expression too large'],
];
for (const [constraint, want] of ERRORS) {
  assert.equal(failure({ constraint }), want, 'error ' + JSON.stringify(constraint.slice(0, 48)));
}
// Unparseable legacy lines are skipped, matching shouldBuild.
const skipped = evaluate({ constraint: '// +build ' + 'a '.repeat(102) });
assert.equal(skipped.included, true);
assert.equal(skipped.active, '+build');
assert.equal(skipped.normalized, '');
assert.equal(skipped.warnings.length, 2);
assert.ok(skipped.warnings[1].includes('was skipped: expression too complex for // +build lines.'));

// ---- Tag satisfaction semantics and reasons.
const tagCase = (constraint, changes) => evaluate({ constraint, ...(changes || {}) });
assert.deepEqual(tagCase('//go:build cgo').tagResults, [{ tag: 'cgo', satisfied: false, reason: 'cgo disabled' }]);
assert.deepEqual(tagCase('//go:build cgo', { cgo: 'on' }).tagResults, [{ tag: 'cgo', satisfied: true, reason: 'cgo enabled' }]);
// A custom -tags value named cgo still satisfies the cgo tag when cgo is off, as in matchTag.
assert.equal(tagCase('//go:build cgo', { tags: 'cgo' }).included, true);
assert.deepEqual(tagCase('//go:build cgo', { tags: 'cgo' }).tagResults, [{ tag: 'cgo', satisfied: true, reason: 'custom -tags' }]);
assert.deepEqual(tagCase('//go:build unix', { goos: 'linux' }).tagResults, [{ tag: 'unix', satisfied: true, reason: 'unix OS' }]);
assert.equal(tagCase('//go:build unix', { goos: 'windows', goarch: 'amd64' }).included, false);
assert.equal(tagCase('//go:build unix', { goos: 'js', goarch: 'wasm' }).included, false);
assert.deepEqual(tagCase('//go:build linux', { goos: 'android', goarch: 'arm64' }).tagResults,
  [{ tag: 'linux', satisfied: true, reason: 'implied by GOOS android' }]);
assert.deepEqual(tagCase('//go:build solaris', { goos: 'illumos', goarch: 'amd64' }).tagResults,
  [{ tag: 'solaris', satisfied: true, reason: 'implied by GOOS illumos' }]);
assert.deepEqual(tagCase('//go:build darwin', { goos: 'ios', goarch: 'arm64' }).tagResults,
  [{ tag: 'darwin', satisfied: true, reason: 'implied by GOOS ios' }]);
assert.deepEqual(tagCase('//go:build go1.21', { goVersion: '1.27' }).tagResults,
  [{ tag: 'go1.21', satisfied: true, reason: 'release tag go1.21' }]);
assert.deepEqual(tagCase('//go:build go1.28').tagResults,
  [{ tag: 'go1.28', satisfied: false, reason: 'release tag newer than Go 1.27' }]);
assert.deepEqual(tagCase('//go:build go1.0').tagResults, [{ tag: 'go1.0', satisfied: false, reason: 'not set' }]);
assert.deepEqual(tagCase('//go:build gccgo', { compiler: 'gccgo' }).tagResults,
  [{ tag: 'gccgo', satisfied: true, reason: 'compiler' }]);
assert.deepEqual(tagCase('//go:build integration', { tags: 'integration, sqlite' }).tagResults,
  [{ tag: 'integration', satisfied: true, reason: 'custom -tags' }]);
assert.deepEqual(tagCase('//go:build boringcrypto', { tags: 'goexperiment.boringcrypto' }).tagResults,
  [{ tag: 'boringcrypto', satisfied: true, reason: 'GOEXPERIMENT tag (goexperiment.boringcrypto)' }]);
assert.deepEqual(tagCase('//go:build boringcrypto', { tags: 'boringcrypto' }).tagResults,
  [{ tag: 'boringcrypto', satisfied: false, reason: 'GOEXPERIMENT tag not set' }]);
assert.deepEqual(tagCase('//go:build plan9').tagResults, [{ tag: 'plan9', satisfied: false, reason: 'not set' }]);
// Both lines are compared; a disagreement is reported and //go:build controls.
const agreed = evaluate({ constraint: '//go:build linux && amd64\n// +build linux,amd64' });
assert.equal(agreed.included, true);
assert.deepEqual(agreed.warnings, []);
assert.equal(agreed.active, 'go:build');
assert.deepEqual(agreed.lines, { goBuild: 1, plusBuild: 1 });
const disagreed = evaluate({ constraint: '//go:build linux\n// +build linux windows', goos: 'windows', goarch: 'amd64' });
assert.equal(disagreed.included, false);
assert.equal(disagreed.active, 'go:build');
assert.equal(disagreed.normalized, 'linux');
assert.equal(disagreed.warnings.length, 1);
assert.ok(disagreed.warnings[0].includes('are not equivalent'));
const legacyOnly = evaluate({ constraint: '// +build linux\n// +build amd64' });
assert.equal(legacyOnly.included, true);
assert.equal(legacyOnly.active, '+build');
assert.equal(legacyOnly.normalized, 'linux && amd64');
assert.deepEqual(legacyOnly.warnings, ['Only legacy // +build lines are present; Go 1.17 and later still honor them, but gofmt rewrites them as a //go:build line.']);
assert.equal(evaluate({ constraint: '// +build' }).included, false);
assert.deepEqual(evaluate({ constraint: '// +build' }).tagResults, [{ tag: 'ignore', satisfied: false, reason: 'not set' }]);

// ---- Header scanning behaviour.
const noConstraint = evaluate({ constraint: '' });
assert.deepEqual({ included: noConstraint.included, active: noConstraint.active, normalized: noConstraint.normalized, tagResults: noConstraint.tagResults, warnings: noConstraint.warnings },
  { included: true, active: 'none', normalized: '', tagResults: [], warnings: [] });
const commentOnly = evaluate({ constraint: '// Package p has no build constraint.' });
assert.equal(commentOnly.active, 'none');
assert.equal(commentOnly.included, true);
assert.equal(commentOnly.normalized, '');
assert.equal(evaluate({ constraint: '//go:build windows\n\npackage main\n//go:build linux' }).included, false);
assert.equal(evaluate({ constraint: '//go:build windows\n\npackage main\n//go:build linux' }).lines.goBuild, 1);
assert.equal(evaluate({ constraint: 'package main\n//go:build windows' }).active, 'none');
assert.equal(evaluate({ constraint: '/* license header */\n//go:build linux' }).included, true);
assert.equal(evaluate({ constraint: '/* multi\nline */\n// +build linux' }).normalized, 'linux');
assert.equal(evaluate({ constraint: '  //go:build linux\r\n' }).included, true);
assert.equal(evaluate({ constraint: '//go:buildfoo' }).active, 'none');
assert.equal(evaluate({ constraint: '// +buildx linux' }).active, 'none');
assert.equal(evaluate({ constraint: '// +buildx linux' }).included, true);
assert.equal(evaluate({ constraint: '//go:build linux\n\n// +build linux windows' }).warnings.length, 1);
// Numeric and case-insensitive inputs are accepted.
assert.equal(evaluate({ constraint: '//go:build linux', goos: ' LINUX ', goarch: 'AMD64', goVersion: 1.27, cgo: 'OFF' }).included, true);
assert.equal(evaluate({ constraint: '//go:build cgo', cgo: true }).included, true);
assert.deepEqual(evaluate({ constraint: '//go:build a', tags: ['b', 'a', 'a'] }).tags, ['a', 'b']);

// ---- Validation refusals.
assert.equal(failure({ constraint: 42 }), 'Build constraint input must be text.');
assert.equal(failure({ constraint: '//' + 'a'.repeat(3999) }), 'Build constraint input must be at most 4000 characters.');
assert.equal(failure({ constraint: '//' + 'a'.repeat(3998) }), null);
assert.equal(failure({ constraint: Array.from({ length: 201 }, () => '// line').join('\n') }),
  'Build constraint input must be at most 200 lines.');
assert.equal(failure({ goos: 'amiga' }), 'Choose a supported GOOS and GOARCH pair from the Go port list.');
assert.equal(failure({ goarch: 'x86' }), 'Choose a supported GOOS and GOARCH pair from the Go port list.');
assert.equal(failure({ goos: 'linux', goarch: 'wasm' }), 'Choose a supported GOOS and GOARCH pair from the Go port list.');
assert.equal(failure({ goos: 'js', goarch: 'amd64' }), 'Choose a supported GOOS and GOARCH pair from the Go port list.');
assert.equal(failure({ goVersion: '1.16' }), 'Go version must be 1.17 through 1.27.');
assert.equal(failure({ goVersion: '1.28' }), 'Go version must be 1.17 through 1.27.');
assert.equal(failure({ goVersion: 'latest' }), 'Go version must be 1.17 through 1.27.');
assert.equal(failure({ goVersion: '1.27.5' }), 'Go version must be 1.17 through 1.27.');
assert.equal(failure({ compiler: 'clang' }), 'Compiler must be gc or gccgo.');
assert.equal(failure({ cgo: 'maybe' }), 'Choose whether cgo is enabled: off or on.');
assert.equal(failure({ tags: 'integration!' }), 'Custom tags must be letters, digits, underscores or dots, separated by commas or spaces.');
assert.equal(failure({ tags: Array.from({ length: 65 }, (_, i) => 't' + i).join(',') }), 'At most 64 custom tags are allowed.');
assert.equal(failure({ tags: 'a'.repeat(65) }), 'Each custom tag must be at most 64 characters.');
assert.equal(failure({ tags: 'a'.repeat(64) }), null);

// ---- Go 1.27.5 toolchain fixture replay.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/go_build_constraint_vectors.json'), 'utf8'));
let fixtureRows = 0;
for (const entry of fixture.cases) {
  const input = {
    constraint: entry.constraint, goos: entry.goos, goarch: entry.goarch,
    goVersion: '1.' + entry.minor, compiler: entry.compiler,
    cgo: entry.cgo ? 'on' : 'off', tags: entry.tags.join(','),
  };
  if (entry.error) {
    const want = entry.error.replace(/^x\.go: /, '');
    assert.equal(failure(input), want, 'fixture error ' + JSON.stringify(entry.constraint).slice(0, 80));
  } else {
    const got = evaluate(input);
    assert.equal(got.included, entry.included, 'fixture ' + JSON.stringify(entry.constraint).slice(0, 120)
      + ' ' + entry.goos + '/' + entry.goarch + ' go1.' + entry.minor);
    assert.equal(refEvaluate(entry.constraint, input), entry.included, 'reference disagrees with Go on fixture');
  }
  fixtureRows += 1;
}
assert.ok(fixtureRows >= 130, 'fixture covers at least 130 toolchain cases');

// ---- Grid: constraint list against a spread of environments.
const GRID_CONSTRAINTS = [
  '//go:build linux', '//go:build amd64', '//go:build linux && amd64',
  '//go:build linux || darwin', '//go:build !windows', '//go:build unix && !cgo',
  '//go:build cgo || gc', '//go:build gccgo', '//go:build go1.17 && !go1.18',
  '//go:build go1.21', '//go:build go1.28', '//go:build android || linux',
  '//go:build ios && darwin', '//go:build illumos || solaris', '//go:build boringcrypto',
  '//go:build unix && (linux || darwin) && !cgo', '//go:build custom && (integration || sqlite)',
  '//go:build !(windows || plan9)', '//go:build (linux && arm64) || (darwin && arm64)',
  '//go:build linux && go1.19 && !windows && (amd64 || arm64)',
  '// +build linux', '// +build linux,amd64', '// +build linux windows',
  '// +build linux,amd64 darwin,arm64', '// +build !windows,!cgo', '// +build go1.18,!go1.22',
  '// +build', '// +build !', '// +build x,y z', '//+build linux',
  '//go:build linux && amd64\n// +build linux,amd64',
  '//go:build linux\n// +build linux windows',
  '//go:build linux && amd64\n\n// +build linux,amd64',
  '//go:build linux\n// +build linux,amd64 darwin,arm64',
];
const GRID_ENVS = [
  { goos: 'linux', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'linux', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'on', tags: '' },
  { goos: 'linux', goarch: 'arm64', goVersion: '1.21', compiler: 'gc', cgo: 'on', tags: 'integration' },
  { goos: 'linux', goarch: '386', goVersion: '1.17', compiler: 'gccgo', cgo: 'off', tags: '' },
  { goos: 'linux', goarch: 'riscv64', goVersion: '1.18', compiler: 'gc', cgo: 'off', tags: 'goexperiment.boringcrypto' },
  { goos: 'darwin', goarch: 'arm64', goVersion: '1.27', compiler: 'gc', cgo: 'on', tags: 'integration,sqlite' },
  { goos: 'darwin', goarch: 'amd64', goVersion: '1.20', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'windows', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'android', goarch: 'arm64', goVersion: '1.27', compiler: 'gc', cgo: 'on', tags: '' },
  { goos: 'ios', goarch: 'arm64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'illumos', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'solaris', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'freebsd', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'on', tags: '' },
  { goos: 'js', goarch: 'wasm', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'plan9', goarch: '386', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'aix', goarch: 'ppc64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'netbsd', goarch: 'arm', goVersion: '1.22', compiler: 'gc', cgo: 'off', tags: 'sqlite' },
  { goos: 'openbsd', goarch: 'arm64', goVersion: '1.27', compiler: 'gccgo', cgo: 'off', tags: '' },
  { goos: 'wasip1', goarch: 'wasm', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'dragonfly', goarch: 'amd64', goVersion: '1.27', compiler: 'gc', cgo: 'off', tags: '' },
  { goos: 'linux', goarch: 's390x', goVersion: '1.19', compiler: 'gc', cgo: 'on', tags: 'custom' },
  { goos: 'windows', goarch: 'arm64', goVersion: '1.25', compiler: 'gc', cgo: 'on', tags: 'integration' },
];
let rows = 0;
for (const constraint of GRID_CONSTRAINTS) {
  for (const env of GRID_ENVS) {
    const input = { constraint, ...env };
    const got = evaluate(input);
    assert.equal(got.included, refEvaluate(constraint, input), 'grid ' + constraint + ' ' + env.goos + '/' + env.goarch);
    assert.equal(got.goVersion, env.goVersion);
    rows += 1;
  }
}
// ---- Grid: every tag on its own, positive and negated, across the environments.
const SINGLE_TAGS = ['linux', 'windows', 'darwin', 'android', 'ios', 'illumos', 'solaris', 'unix', 'plan9', 'js', 'wasm',
  'amd64', 'arm64', '386', 'gc', 'gccgo', 'cgo', 'go1.17', 'go1.18', 'go1.21', 'go1.22', 'go1.25', 'go1.28', 'go1.0',
  'integration', 'sqlite', 'custom', 'goexperiment.boringcrypto', 'boringcrypto', 'unknown'];
for (const env of GRID_ENVS) {
  const parsed = envFromInput({ ...env, tags: env.tags });
  for (const tag of SINGLE_TAGS) {
    const positive = evaluate({ ...env, constraint: '//go:build ' + tag });
    const negated = evaluate({ ...env, constraint: '//go:build !' + tag });
    const want = refTagOk(tag, parsed);
    assert.equal(positive.included, want, 'single tag ' + tag + ' ' + env.goos + '/' + env.goarch + ' cgo ' + env.cgo);
    assert.equal(negated.included, !want, 'negated tag ' + tag + ' ' + env.goos + '/' + env.goarch + ' cgo ' + env.cgo);
    assert.equal(positive.tagResults[0].tag, tag);
    assert.equal(positive.tagResults[0].satisfied, want);
    rows += 2;
  }
}
assert.ok(rows >= 1800, 'the grid covers at least 1,800 rows');

// ---- Seeded sweep over generated expressions, plus normalized round trips.
let seed = 20261221;
const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const ATOMS = ['linux', 'windows', 'darwin', 'android', 'ios', 'unix', 'cgo', 'gc', 'gccgo', 'amd64', 'arm64',
  'wasm', 'js', 'plan9', 'go1.17', 'go1.21', 'go1.28', 'integration', 'sqlite', 'boringcrypto', 'goexperiment.boringcrypto', 'x'];
function randomExpr(depth) {
  const r = random();
  if (depth >= 3 || r < 0.45) return ATOMS[Math.floor(random() * ATOMS.length)];
  if (r < 0.6) return '!(' + randomExpr(depth + 1) + ')';
  if (r < 0.8) return '(' + randomExpr(depth + 1) + ' && ' + randomExpr(depth + 1) + ')';
  return '(' + randomExpr(depth + 1) + ' || ' + randomExpr(depth + 1) + ')';
}
function randomLegacy() {
  const clauses = [];
  const count = 1 + Math.floor(random() * 3);
  for (let i = 0; i < count; i += 1) {
    const terms = [];
    const n = 1 + Math.floor(random() * 3);
    for (let j = 0; j < n; j += 1) {
      let atom = ATOMS[Math.floor(random() * ATOMS.length)];
      if (atom === 'goexperiment.boringcrypto') atom = 'boringcrypto';
      if (random() < 0.3) atom = '!' + atom;
      terms.push(atom);
    }
    clauses.push(terms.join(','));
  }
  return clauses.join(' ');
}
const SWEEP_ENVS = GRID_ENVS;
let swept = 0;
for (let trial = 0; trial < 300; trial += 1) {
  const env = SWEEP_ENVS[Math.floor(random() * SWEEP_ENVS.length)];
  let constraint;
  if (random() < 0.7) constraint = '//go:build ' + randomExpr(0);
  else if (random() < 0.5) constraint = '// +build ' + randomLegacy();
  else constraint = '//go:build ' + randomExpr(0) + '\n// +build ' + randomLegacy();
  const input = { constraint, ...env };
  const got = evaluate(input);
  assert.equal(got.included, refEvaluate(constraint, input), 'sweep ' + constraint + ' ' + env.goos + '/' + env.goarch);
  if (got.normalized !== '' && got.active === 'go:build') {
    const round = evaluate({ ...env, constraint: '//go:build ' + got.normalized });
    assert.equal(round.included, got.included, 'normalized expression round trip ' + got.normalized);
  }
  swept += 1;
}

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.length, 3161, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, 2899, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 84, 'Developer count');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Go Build Constraint Evaluator');
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.legacyCategory, null);
assert.equal(record.added, '2026-12-21T20:38:33Z');
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are internally unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are internally unique');
assert.ok(record.method.length > 1200, 'method must describe the rules');
assert.equal(record.sources.length, 5, 'five sources');
const SOURCE_PREFIXES = [
  'https://pkg.go.dev/go/build#hdr-Build_Constraints',
  'https://pkg.go.dev/go/build/constraint',
  'https://raw.githubusercontent.com/golang/go/go1.27.5/src/go/build/build.go',
  'https://raw.githubusercontent.com/golang/go/go1.27.5/src/go/build/constraint/expr.go',
  'https://go.dev/doc/install/source#environment',
];
for (const prefix of SOURCE_PREFIXES) {
  assert.ok(record.sources.some((source) => source.url === prefix), 'source present: ' + prefix);
}
assert.ok(record.sources.every((source) => typeof source.title === 'string' && source.title.length > 30), 'source titles are specific');
assert.equal(record.testCases.length, 40, '40 catalog cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 10);
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 20);
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = evaluate(testCase.input);
  const expected = testCase.expected;
  for (const field of Object.keys(expected)) {
    assert.deepEqual(result[field], expected[field], testCase.name + ' ' + field);
  }
}

// ---- The catalog is the single place a name or alias may live.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'the name appears once');
for (const tag of ['go', 'golang', 'go-build', 'build-constraint', 'build-tag', 'goos', 'goarch']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  for (const tag of ['go', 'golang', 'go-build', 'build-constraint', 'build-tag', 'goos', 'goarch', 'toolchain']) {
    assert.ok(!(tool.tags || []).includes(tag), 'new tag is unique to this tool: ' + tag + ' (' + tool.slug + ')');
  }
}

// ---- Page contract.
assert.ok(/<h1>Go Build Constraint Evaluator<\/h1>/.test(html), 'heading');
assert.ok(/<form id="gbc-form" novalidate>/.test(html), 'form');
for (const id of ['in-constraint', 'constraint-help', 'in-goos', 'goos-help', 'in-goarch', 'goarch-help',
  'in-version', 'version-help', 'in-compiler', 'compiler-help', 'in-cgo', 'cgo-help',
  'in-tags', 'tags-help', 'err', 'run', 'reset', 'out', 'warn']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
for (const label of ['Build constraint lines', 'GOOS', 'GOARCH', 'Go version', 'Compiler', 'cgo', 'Custom tags']) {
  assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
}
assert.ok(/<textarea id="in-constraint"[^>]*>\/\/go:build linux &amp;&amp; amd64<\/textarea>/.test(html), 'default constraint');
assert.ok(/<option value="linux" selected>linux<\/option>/.test(html), 'default GOOS');
assert.ok(/<option value="amd64" selected>amd64<\/option>/.test(html), 'default GOARCH');
assert.ok(/<option value="1.27" selected>1\.27<\/option>/.test(html), 'default Go version');
assert.ok(/<option value="gc" selected>gc<\/option>/.test(html), 'default compiler');
assert.ok(/<option value="off" selected>off<\/option>/.test(html), 'default cgo');
assert.ok(/<button type="submit" id="run">Evaluate constraint<\/button>/.test(html), 'submit button');
assert.ok(/<button type="button" class="secondary" id="reset">Reset<\/button>/.test(html), 'reset button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-describedby="/.test(html), 'fields reference help text');
assert.ok(/no storage, uploads or network access/.test(html), 'the note states local only');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden rows stay hidden');
assert.ok(/@media \(min-width:780px\)\{\.grid2\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/.test(html),
  'six fields lay out as a 3x2 grid on desktop');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/<script[^>]+src="(?!\/assets\/)/.test(html), 'only local scripts');
assert.ok(!/\son(click|input|change|submit|keydown)=/.test(html), 'no inline event handlers');
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html),
  'page must not use the network or storage');
assert.equal(html.match(/<script/g).length, 3, 'theme init, shared app and the tool script');
assert.ok(html.includes('/assets/app.js'), 'shared script missing');
assert.ok(html.includes('/assets/style.css'), 'shared stylesheet missing');
assert.ok(/GoConstraintCore/.test(html), 'core export present');
const ids = html.match(/\bid="[^"]+"/g).map((value) => value.slice(4, -1));
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');

console.log('go build constraint: ' + record.testCases.length + ' catalog cases, ' + fixtureRows
  + ' toolchain vectors, ' + rows + ' grid rows, ' + swept + ' swept trials passed');
