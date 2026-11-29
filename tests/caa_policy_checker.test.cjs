/* CAA policy checker: replays every catalog case, re-checks RFC 8659's own examples and
   the property-precedence table against an independent reading of the rules, and pins the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'caa-policy-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* caa-core:start */';
const endMarker = '/* caa-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CaaCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2574, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2313, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 59, 'Security count');
assert.equal(entry.category, 'Security', 'category');
assert.equal(entry.subcategory, 'Analysis & validation', 'subcategory');
assert.equal(entry.risk, 'moderate', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.reviewedAt, null, 'not reviewed yet');
assert.equal(entry.testCases.length, 31, `expected 31 cases, found ${entry.testCases.length}`);
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'golden').length, 20, 'goldens pinned');
assert.equal(entry.testCases.filter((testCase) => testCase.kind === 'validation').length, 11, 'refusals pinned');
assert.ok(entry.sources.some((source) => /rfc8659\.html#section-3$/.test(source.url || '')), 'RFC 8659 section 3 cited');
assert.ok(entry.sources.some((source) => /rfc8659\.html#section-4\.3$/.test(source.url || '')), 'RFC 8659 section 4.3 cited');
assert.ok(entry.sources.some((source) => /letsencrypt\.org\/docs\/caa\//.test(source.url || '')), 'a CA practice note cited');
assert.ok(/issuewild/.test(entry.description), 'description names issuewild');
assert.ok(typeof entry.method === 'string' && /RFC 8659 section 3/.test(entry.method), 'method is a plain string');
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');

// ---- No other record claims this slug, name or alias.
for (const other of catalog.tools) {
  if (other.slug === slug) continue;
  assert.notEqual(other.name.toLowerCase(), entry.name.toLowerCase(), `name claimed by ${other.slug}`);
  for (const alias of other.aliases || []) {
    assert.ok(!entry.aliases.map((value) => value.toLowerCase()).includes(alias.toLowerCase()),
      `alias ${alias} claimed by ${other.slug}`);
  }
}

// ---- Catalog cases: every golden and every refusal, replayed through the page core.
for (const testCase of entry.testCases) {
  const label = testCase.name;
  if (testCase.expected.error) {
    assert.throws(() => C.run(testCase.input), (error) => error.message === testCase.expected.error, label);
    continue;
  }
  const result = C.run(testCase.input);
  for (const [key, value] of Object.entries(testCase.expected)) {
    assert.equal(result[key], value, `${label}: ${key}`);
  }
  assert.equal(result.rows.length, result.recordCount, `${label}: one row per record`);
  assert.equal(result.warnings.length, result.warningCount, `${label}: warning array`);
}

const base = () => ({ domain: 'example.com', ca: 'ca-a.example', wildcard: false, records: '0 issue "ca-a.example"' });
const run = (over) => C.run(Object.assign(base(), over));

// ---- RFC 8659 section 3: the climb is a chain of parent labels and stops at the first set.
const climbNone = run({ domain: 'x.y.z', records: 'a.b. 0 issue "ca-a.example"' });
assert.equal(climbNone.verdict, 'none');
assert.equal(climbNone.checked.map((step) => step.name).join('|'), 'x.y.z|y.z|z', 'every label is tried');
assert.equal(climbNone.checked.map((step) => step.count).join('|'), '0|0|0', 'no set anywhere');
const climbParent = run({ domain: 'x.y.z', records: 'y.z. 0 issue "ca-a.example"' });
assert.equal(climbParent.verdict, 'allowed');
assert.equal(climbParent.decidingOwner, 'y.z');
assert.equal(climbParent.checked.map((step) => step.count).join('|'), '0|1', 'the climb stops at y.z');
const climbChild = run({ domain: 'x.y.z', records: 'x.y.z. 0 issue ";"\ny.z. 0 issue "ca-a.example"' });
assert.equal(climbChild.verdict, 'denied', 'the child set wins and does not merge');
assert.equal(climbChild.relevantCount, 1, 'only the child set applies');
assert.ok(climbChild.warnings.some((warning) => /replaced by it/.test(warning)), 'the overridden parent is named');
const tld = run({ domain: 'example.com', records: 'com. 0 issue "ca-a.example"' });
assert.equal(tld.verdict, 'allowed', 'a single-label set is still on the climb');
assert.ok(tld.warnings.some((warning) => /single-label/.test(warning)), 'the single-label set is reported');

// ---- Property precedence table, written out as rules rather than read from the page.
const issue = '0 issue "ca-a.example"';
const wild = '0 issuewild "ca-b.example"';
const critical = '128 tbs "unknown"';
const rule = (hasIssue, hasWild, hasCritical, ca, wildcard) => {
  if (hasCritical) return { verdict: 'blocked', property: 'none', decidingIndex: 0 };
  if (wildcard && hasWild) return { verdict: ca === 'ca-b.example' ? 'allowed' : 'denied', property: 'issuewild' };
  if (hasIssue) return { verdict: ca === 'ca-a.example' ? 'allowed' : 'denied', property: 'issue' };
  return { verdict: 'open', property: 'none' };
};
for (const hasIssue of [true, false]) {
  for (const hasWild of [true, false]) {
    for (const hasCritical of [true, false]) {
      for (const ca of ['ca-a.example', 'ca-b.example', 'ca-c.example']) {
        for (const wildcard of [true, false]) {
          const lines = [];
          if (hasIssue) lines.push(issue);
          if (hasWild) lines.push(wild);
          if (hasCritical) lines.push(critical);
          if (!lines.length) lines.push('0 iodef "mailto:sec@example.com"');
          const result = C.run({ domain: 'example.com', ca, wildcard, records: lines.join('\n') });
          const expected = rule(hasIssue, hasWild, hasCritical, ca, wildcard);
          const label = `issue=${hasIssue} wild=${hasWild} critical=${hasCritical} ca=${ca} wildcard=${wildcard}`;
          assert.equal(result.verdict, expected.verdict, label);
          assert.equal(result.property, expected.property, label);
          if (expected.verdict === 'allowed' || expected.verdict === 'blocked') {
            assert.ok(result.decidingIndex > 0, label);
          } else {
            assert.equal(result.decidingIndex, 0, label);
          }
        }
      }
    }
  }
}
// A critical unknown tag only blocks when it is in the applied set.
assert.throws(() => C.run({ domain: 'www.example.com', ca: 'ca-a.example', records: '128 tbs "x" at example.com' }),
  /a CAA record needs a flag, a tag and a value/, 'the words after a value are refused');

// ---- Issue values: additive, case-insensitive, and malformed values never authorize.
const additive = run({ records: `${issue}\n0 issue ";"\n0 issue "CA-A.Example"` });
assert.equal(additive.verdict, 'allowed', 'the named issuer still authorizes');
assert.equal(additive.authorizedIssuers, 1, 'duplicates count once');
assert.ok(additive.warnings.some((warning) => /additive/.test(warning)), 'the empty record is explained');
for (const value of ['ca-a.example.', 'ca_a.example', 'ca-a.example/path', 'ca-a.example; account']) {
  const result = C.run({ domain: 'example.com', ca: 'ca-a.example', records: `0 issue "${value}"` });
  assert.equal(result.verdict, 'denied', `a value outside the grammar must not authorize: ${value}`);
  assert.equal(result.authorizedIssuers, 0, `no issuer is read from ${value}`);
}
const params = run({ records: '0 issue "ca-a.example; account=230123; validationmethods=dns-01"' });
assert.equal(params.verdict, 'allowed');
assert.equal(params.rows[0].params.map((param) => param.tag).join('|'), 'account|validationmethods');

// ---- Wildcard rules: issuewild replaces issue, and is ignored for a plain name.
const wildPrecedence = C.run({ domain: 'example.com', ca: 'ca-a.example', wildcard: true,
  records: `${issue}\n${wild}` });
assert.equal(wildPrecedence.verdict, 'denied', 'issue is ignored while issuewild is present');
assert.ok(wildPrecedence.warnings.some((warning) => /issue names ca-a\.example/.test(warning)),
  'the ignored issue record is named');
const wildIgnored = run({ records: `${issue}\n${wild}` });
assert.equal(wildIgnored.verdict, 'allowed', 'issue still governs a plain name');
assert.ok(wildIgnored.warnings.some((warning) => /ignored for a name that is not a wildcard/.test(warning)),
  'the ignored issuewild record is named');
const emptyWildcard = C.run({ domain: 'example.com', ca: 'ca-a.example', wildcard: true,
  records: `0 issuewild ";"\n${issue}` });
assert.equal(emptyWildcard.verdict, 'denied', 'an empty issuewild denies wildcard issuance');
assert.equal(emptyWildcard.property, 'issuewild');

// ---- Parser: zone and dig forms, comments, quoting, owners.
const dig = run({ records: 'example.com. 3600 IN CAA 0 issue "ca-a.example"' });
assert.equal(dig.verdict, 'allowed');
assert.equal(dig.rows[0].owner, 'example.com');
const upper = run({ records: `example.com. IN CAA 0 ISSUE "ca-a.example"\nExample.COM. 0 issue ";"` });
assert.equal(upper.rows[0].tag, 'issue', 'tags are matched without regard to case');
assert.equal(upper.relevantCount, 2, 'owners are normalised');
assert.ok(upper.warnings.some((warning) => /lowercase/.test(warning)), 'uppercase tags are noted');
const comments = run({ records: '; zone header\n;; ANSWER SECTION:\nexample.com. 300 IN CAA 0 issue "ca-a.example"\n' });
assert.equal(comments.recordCount, 1, 'comment lines are skipped');
assert.throws(() => run({ records: '0 issue "ca-a.example"\n0 issue' }), /Line 2: a CAA record needs/);
assert.throws(() => run({ records: '0 issue ; note' }),
  /quote the value if it contains a space or a semicolon/, 'an unquoted semicolon is a comment');
assert.throws(() => run({ records: 'example.com. 0 issue "x"\n0 issue "y"' }), /has no owner name/);
const wildcardOwner = run({ records: '*.example.com. 0 issue "ca-a.example"' });
assert.equal(wildcardOwner.verdict, 'none', 'a wildcard owner is never queried');
assert.ok(wildcardOwner.warnings.some((warning) => /wildcard owner/.test(warning)));
assert.throws(() => run({ records: '300 issue "x"' }), /flag must be a whole number/);
assert.throws(() => run({ records: '0 is_sue "x"' }), /tag may only contain letters and digits/);
assert.throws(() => run({ records: '0 issue "unterminated' }), /quoted value is not closed/);
assert.throws(() => run({ domain: '', records: issue }), /Enter the name being certified/);
assert.throws(() => run({ domain: '*.example.com', records: issue }), /wildcard box instead/);
assert.throws(() => run({ ca: 'a/b', records: issue }), /must be a domain name/);
assert.throws(() => run({ records: '   ' }), /at least one CAA record/);

// ---- Notes: duplicates, reserved flags, iodef schemes, unused records.
const duplicate = run({ records: `${issue}\n${issue}` });
assert.equal(duplicate.authorizedIssuers, 1, 'the issuer is counted once');
assert.ok(duplicate.warnings.some((warning) => /identical/.test(warning)));
const reserved = run({ records: '3 issue "ca-a.example"' });
assert.ok(reserved.warnings.some((warning) => /reserved flag bits/.test(warning)));
assert.equal(reserved.verdict, 'allowed', 'reserved bits are ignored for processing');
const badIodef = run({ records: `${issue}\n0 iodef "ftp://example.com/report"` });
assert.equal(badIodef.verdict, 'allowed', 'iodef never restricts issuance');
assert.ok(badIodef.warnings.some((warning) => /not usable/.test(warning)));
const offPath = run({ domain: 'www.example.com', records: 'other.example. 0 issue "ca-a.example"' });
assert.equal(offPath.verdict, 'none');
assert.ok(offPath.warnings.some((warning) => /lookup path/.test(warning)));

// ---- Determinism and input safety.
const frozen = Object.freeze(base());
assert.deepEqual(C.run(frozen), C.run(frozen), 'repeated calls agree');
assert.equal(C.run(base()).decidingOwner, 'example.com', 'the default owner is the queried name');
const big = Array.from({ length: 201 }, () => issue).join('\n');
assert.throws(() => C.run({ domain: 'example.com', ca: 'ca-a.example', records: big }), /at most 200 CAA records/);

// ---- Page contract: labelled fields, announced results, no outbound requests.
assert.ok(/<form id="caa-form"/.test(html), 'form present');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
for (const id of ['in-domain', 'in-ca', 'in-records']) {
  assert.ok(new RegExp(`<label class="f" for="${id}"`).test(html), `label for ${id}`);
  assert.ok(new RegExp(`id="${id}"`).test(html), `control ${id}`);
}
assert.ok(/<label class="check" for="in-wildcard">/.test(html), 'the wildcard box is labelled');
assert.ok(/min-height:44px/.test(html) && /min-height:46px/.test(html), 'tap targets are sized');
assert.ok(html.includes('/assets/theme-init.js') && html.includes('/assets/app.js'), 'shared assets');
const offsite = html.match(/https?:\/\/[^\s"'<>]+/g) || [];
assert.deepEqual(offsite.filter((url) => !/^https?:\/\/www\.w3\.org\//.test(url)), [],
  'no external reference; citations live in the catalog');
assert.ok(!/\son(click|change|input|submit|load|error|focus|blur|keydown|keyup)\s*=/.test(html), 'no inline event handlers');
assert.ok(!/\beval\s*\(|new Function\s*\(/.test(html), 'no dynamic code evaluation');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage/.test(html), 'no network or storage');
assert.ok(/<button class="primary" type="submit">/.test(html), 'a submit button');
assert.ok(/id="reset"/.test(html), 'a reset button');
assert.ok(/id="copy"/.test(html), 'a copy button');
assert.ok(!/class="back"|← All tools/.test(html), 'navigation stays in the shared shell');

console.log('CAA policy checker suite ok');
