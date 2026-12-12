/* SDDL security descriptor decoder: an independent Python oracle that builds every
   access mask from the individual rights constants, the published Microsoft ACE
   examples, the SID alias and well-known tables, the validation messages, the
   catalog cases and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'sddl-security-descriptor-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* sddl-core:start */');
const end = html.indexOf('/* sddl-core:end */');
assert.ok(start > -1 && end > start, 'core markers missing');
const coreSource = html.slice(start, end + '/* sddl-core:end */'.length);
assert.ok(!/document\.|window\./.test(coreSource), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = SddlCore;', sandbox);
const C = sandbox.module.exports;

const decode = (sddl, objectType = 'file') => C.analyze({ sddl, objectType });
const failure = (sddl, objectType = 'file') => {
  try { C.analyze({ sddl, objectType }); } catch (error) { return error.message; }
  return null;
};
const masks = (result) => result.dacl.aces.map((ace) => ace.maskHex);
// Arrays created inside the vm context carry another Array prototype, so compare values.
const eq = (actual, expected, label) => {
  const left = actual == null ? actual : JSON.stringify(Array.from(actual));
  assert.equal(left, JSON.stringify(expected), label);
};

// ---- The published ACE strings. Microsoft's ACE page prints the mask for
//      RPWPCCDCLCSWRCWDWOGA as 0x100e003f, and its security descriptor page prints
//      0x000f003f for RPWPCCDCLCRCWOWDSDSW.
assert.equal(masks(decode('D:(A;;RPWPCCDCLCSWRCWDWOGA;;;WD)', 'ds'))[0], '0x100E003F');
assert.equal(masks(decode('D:(A;;RPWPCCDCLCRCWOWDSDSW;;;WD)', 'ds'))[0], '0x000F003F');

// ---- The documented right codes: file and registry generic composites.
assert.equal(masks(decode('D:(A;;FA;;;WD)'))[0], '0x001F01FF');
assert.equal(masks(decode('D:(A;;FR;;;WD)'))[0], '0x00120089');
assert.equal(masks(decode('D:(A;;FW;;;WD)'))[0], '0x00120116');
assert.equal(masks(decode('D:(A;;FX;;;WD)'))[0], '0x001200A0');
assert.equal(masks(decode('D:(A;;KA;;;WD)', 'registry'))[0], '0x000F003F');
assert.equal(masks(decode('D:(A;;KR;;;WD)', 'registry'))[0], '0x00020019');
assert.equal(masks(decode('D:(A;;KW;;;WD)', 'registry'))[0], '0x00020006');
assert.equal(masks(decode('D:(A;;KX;;;WD)', 'registry'))[0], '0x00020019');
assert.equal(masks(decode('D:(A;;GA;;;WD)'))[0], '0x10000000');
assert.equal(masks(decode('D:(A;;GR;;;WD)'))[0], '0x80000000');
assert.equal(masks(decode('D:(A;;GW;;;WD)'))[0], '0x40000000');
assert.equal(masks(decode('D:(A;;GX;;;WD)'))[0], '0x20000000');
assert.equal(masks(decode('D:(A;;SD;;;WD)'))[0], '0x00010000');
assert.equal(masks(decode('D:(A;;RC;;;WD)'))[0], '0x00020000');
assert.equal(masks(decode('D:(A;;WD;;;WD)'))[0], '0x00040000');
assert.equal(masks(decode('D:(A;;WO;;;WD)'))[0], '0x00080000');
assert.equal(masks(decode('D:(A;;0x1200a0;;;WD)'))[0], '0x001200A0');

// ---- The same mask names different rights per object type.
assert.ok(decode('D:(A;;0x1F01FF;;;WD)', 'file').dacl.aces[0].rights.includes('File read data or list directory'));
assert.ok(decode('D:(A;;0x1F01FF;;;WD)', 'registry').dacl.aces[0].rights.includes('Query value'));
assert.ok(decode('D:(A;;0x1F01FF;;;WD)', 'ds').dacl.aces[0].rights.includes('Read property'));
assert.ok(decode('D:(ML;;NW;;;ME)', 'label').dacl.aces[0].rights.includes('No write up'));
eq(decode('D:(A;;RC;;;WD)').dacl.aces[0].rights, ['Read control']);

// ---- ACE types and flags.
assert.equal(decode('D:(D;;GA;;;WD)').dacl.aces[0].typeLabel, 'Access denied');
assert.equal(decode('D:(OA;;CCDC;aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb;;AO)', 'ds').dacl.aces[0].typeLabel, 'Object access allowed');
assert.equal(decode('S:(AU;SAFA;FA;;;WD)').sacl.aces[0].typeLabel, 'System audit');
assert.equal(decode('D:(ML;;NW;;;ME)', 'label').dacl.aces[0].kind, 'label');
const flagged = decode('D:(A;CIOIIO;FA;;;SY)').dacl.aces[0];
eq(flagged.flags.map((flag) => flag.code), ['CI', 'OI', 'IO']);
assert.equal(flagged.inheritOnly, true);
assert.equal(decode('D:(OA;;CCDC;aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb;bbbbbbbb-1111-2222-3333-cccccccccccc;AO)', 'ds').dacl.aces[0].objectGuid,
  'aaaaaaaa-0000-1111-2222-bbbbbbbbbbbb');

// ---- SIDs: aliases, well-known names, the domain RID form and the structural fallback.
const ownerOf = (sddl) => decode(sddl).owner;
assert.equal(ownerOf('O:BAD:').canonical, 'S-1-5-32-544');
assert.equal(ownerOf('O:BAD:').name, 'Built-in administrators');
assert.equal(ownerOf('O:WDD:').canonical, 'S-1-1-0');
assert.equal(ownerOf('O:WDD:').name, 'Everyone');
assert.equal(ownerOf('O:DAD:').canonical, null);
assert.equal(ownerOf('O:DAD:').name, 'Domain administrators');
assert.equal(ownerOf('O:S-1-5-18D:').name, 'Local system');
assert.equal(ownerOf('O:S-1-5-21-397955417-626881126-188441444-512D:').name, 'Domain admins (domain RID 512)');
assert.equal(ownerOf('O:S-1-5-21-397955417-626881126-188441444-9999D:').name, null);
assert.equal(ownerOf('O:S-1-5-21-397955417-626881126-188441444D:').name, 'Domain SID');
assert.equal(ownerOf('O:S-1-16-8192D:').name, 'Medium integrity level');
const domain = ownerOf('O:S-1-5-21-397955417-626881126-188441444-512D:');
assert.equal(domain.canonical, 'S-1-5-21-397955417-626881126-188441444-512');
eq(domain.subauthorities, ['21', '397955417', '626881126', '188441444', '512']);

// ---- ACL flags and the two DACL states that are easy to misread.
eq(decode('D:PAI(A;;FA;;;SY)').daclFlags, ['Protected', 'Auto-inherited']);
assert.equal(decode('D:NO_ACCESS_CONTROL').dacl.nullAcl, true);
assert.ok(decode('D:NO_ACCESS_CONTROL').warnings.some((line) => line.startsWith('D:NO_ACCESS_CONTROL is a null DACL')));
assert.ok(decode('D:').warnings.some((line) => line.startsWith('D: with no ACEs is an empty DACL')));
assert.equal(decode('D:').dacl.aces.length, 0);
assert.ok(decode('O:BAG:SY').warnings.some((line) => line.startsWith('There is no D: component')));
assert.ok(decode('D:PAI(A;;FA;;;SY)').warnings.some((line) => line.includes('both auto-inherited (AI) and protected (P)')));
assert.ok(decode('S:(AU;;FA;;;WD)').warnings.some((line) => line.startsWith('SACL ACE 1 sets neither SA')));
assert.equal(decode('S:(AU;SAFA;FA;;;WD)').warnings.filter((line) => line.startsWith('SACL ACE')).length, 0);
assert.ok(decode('D:(A;IO;FA;;;SY)').warnings.some((line) => line.startsWith('DACL ACE 1 is inherit-only')));
assert.ok(decode('D:(A;;GA;;;WD)').warnings.some((line) => line.includes('gives Everyone (WD) generic all')));
assert.equal(decode('D:(D;;GA;;;WD)(A;;GA;;;WD)').warnings.some((line) => line.includes('gives Everyone')), false);
assert.equal(decode('D:(A;;FR;;;WD)').warnings.length, 0);
assert.equal(decode('O:BAG:SYD:(A;;FA;;;SY)(A;;FA;;;BA)(A;;FR;;;BU)').warnings.length, 0);

// ---- Validation messages are the page's own copy.
assert.equal(failure(''), C.MESSAGES.empty);
assert.equal(failure('X:BAD:(A;;FA;;;WD)'), 'Sections must start with O:, G:, D: or S:; found \u201cX:\u201d.');
assert.equal(failure('D:(A;;FA;;;XX)'), '\u201cXX\u201d is not an SDDL SID alias.');
assert.equal(failure('D:(A;;FA;;;WD'), 'ACE 1 is not closed with a bracket.');
assert.equal(failure('D:(A;;FA;WD)'), C.MESSAGES.aceFields.replace('{index}', '1'));
assert.equal(failure('D:(Q;;FA;;;WD)'), C.MESSAGES.aceType.replace('{index}', '1').replace('{code}', 'Q'));
assert.equal(failure('D:(A;ZZ;FA;;;WD)'), C.MESSAGES.aceFlag.replace('{index}', '1').replace('{code}', 'ZZ'));
assert.equal(failure('D:(A;;FQ;;;WD)'), C.MESSAGES.rights.replace('{index}', '1').replace('{code}', 'FQ'));
assert.equal(failure('D:(A;;0xZZ;;;WD)'), C.MESSAGES.rightsHex.replace('{index}', '1'));
assert.equal(failure('D:(OA;;CCDC;zzz;;AO)'), C.MESSAGES.guid.replace('{index}', '1').replace('{text}', 'zzz'));
assert.equal(failure('O:S-1-5-18O:S-1-5-18'), 'The O: component appears more than once.');
assert.equal(failure('O:S-2-5-18D:(A;;FA;;;WD)'), 'Only revision 1 SIDs are defined in SDDL; \u201cS-2-5-18\u201d has revision 2.');
assert.equal(failure('D:(A;;FA;;;S-1-5)'), '\u201cS-1-5\u201d is not a SID: use S-1-5-32-544 or a two-letter SDDL alias such as BA.');
assert.equal(failure('D:' + '(A;;FA;;;WD)'.repeat(65)), C.MESSAGES.tooMany);
assert.equal(failure('D:' + '(A;;FA;;;WD)'.repeat(64)), null);
assert.equal(C.analyze({ sddl: 'D:' + '(A;;FA;;;WD)'.repeat(64) }).aceCount, 64);

// ---- The independent fixture: 52 vectors from the Decimal-free oracle that builds
//      every mask out of individual rights constants.
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/sddl_security_descriptor_vectors.json'), 'utf8'));
assert.equal(fixture.slug, slug);
assert.equal(fixture.vectors.length, 52, 'vector count');
for (const vector of fixture.vectors) {
  const got = decode(vector.input.sddl, vector.input.objectType);
  const want = vector.expected;
  const where = vector.input.sddl;
  const normalize = (sid) => (sid ? (sid.canonical || sid.alias) : null);
  const wantSid = (sid) => (sid ? (sid.canonical || sid.alias) : null);
  assert.equal(normalize(got.owner), wantSid(want.owner), where + ': owner');
  assert.equal(normalize(got.group), wantSid(want.group), where + ': group');
  for (const section of ['dacl', 'sacl']) {
    const expected = want[section];
    const actual = got[section];
    if (expected === null) {
      assert.equal(actual, null, where + ': ' + section + ' should be absent');
      continue;
    }
    assert.ok(actual, where + ': ' + section + ' should be present');
    eq(actual.flags.map((flag) => flag.code), expected.flags, where + ': ' + section + ' flags');
    assert.equal(actual.aces.length, expected.aces.length, where + ': ' + section + ' ACE count');
    expected.aces.forEach((ace, index) => {
      const row = actual.aces[index];
      assert.equal(row.type, ace.type, where + ': ace ' + index + ' type');
      assert.equal(row.maskHex, ace.maskHex, where + ': ace ' + index + ' mask');
      eq(row.rights, ace.rights, where + ': ace ' + index + ' rights');
      assert.equal(row.sid.canonical || row.sid.alias, ace.sid, where + ': ace ' + index + ' SID');
      assert.equal(row.kind, ace.kind, where + ': ace ' + index + ' kind');
      assert.equal(row.mask.toString(16).toUpperCase().padStart(8, '0'), ace.maskHex.slice(2), where + ': ace ' + index + ' numeric mask');
    });
  }
  assert.equal(got.warnings.length, want.warnings, where + ': warning count');
}

// ---- The catalog record and its 27 cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.category, 'Security');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.testCases.length, 27, 'catalog case count');
assert.equal(record.sources.length, 4);
for (const source of record.sources) {
  assert.ok(/^https:\/\/learn\.microsoft\.com\//.test(source.url), 'source URL is on learn.microsoft.com');
  assert.ok(source.title.length > 60, 'source title names the document and the part used');
}
for (const testCase of record.testCases) {
  if (testCase.expectedError) {
    assert.equal(failure(testCase.input.sddl, testCase.input.objectType), testCase.expectedError, testCase.name);
    continue;
  }
  const got = decode(testCase.input.sddl, testCase.input.objectType);
  const want = testCase.expected;
  assert.equal(got.owner ? (got.owner.canonical || got.owner.alias) : null, want.owner, testCase.name + ': owner');
  assert.equal(got.owner ? (got.owner.name || null) : null, want.ownerName, testCase.name + ': owner name');
  assert.equal(got.group ? (got.group.canonical || got.group.alias) : null, want.group, testCase.name + ': group');
  assert.equal(got.aceCount, want.aceCount, testCase.name + ': ACE count');
  assert.equal(got.allowCount, want.allowCount, testCase.name + ': allow count');
  assert.equal(got.denyCount, want.denyCount, testCase.name + ': deny count');
  eq(got.daclFlags, want.daclFlags, testCase.name + ': DACL flags');
  assert.equal(got.warnings.length, want.warningCount, testCase.name + ': warning count');
  if (want.daclMasks) eq(got.dacl ? masks(got) : null, want.daclMasks, testCase.name + ': DACL masks');
  if (want.saclMasks) eq(got.sacl ? got.sacl.aces.map((ace) => ace.maskHex) : null, want.saclMasks, testCase.name + ': SACL masks');
}

// ---- Page contract: shell, form, live region, no third-party requests.
assert.ok(/<title>SDDL Security Descriptor Decoder/.test(html), 'title');
assert.ok(/<h1>SDDL Security Descriptor Decoder<\/h1>/.test(html), 'heading');
assert.ok(/id="sddl-form"/.test(html) && /novalidate/.test(html), 'form');
assert.ok(/<textarea id="sddl"/.test(html), 'textarea input');
assert.ok(/id="object-type"/.test(html), 'object type select');
assert.ok(/aria-live="polite"/.test(html), 'live regions');
assert.ok(/id="reset"/.test(html), 'reset control');
assert.ok(/@media \(max-width:360px\)/.test(html), 'narrow-width rule');
assert.ok(html.indexOf('/assets/style.css') > -1 && html.indexOf('/assets/app.js') > -1, 'shared shell assets');
assert.equal(/https?:\/\//.test(html.slice(html.indexOf('<body>'))), false, 'no absolute URL in the body');
assert.equal(/<link[^>]+href="https?:/.test(html), false, 'no third-party stylesheet');
assert.equal(/<script[^>]+src="https?:/.test(html), false, 'no third-party script');
assert.equal(/eval\(|new Function\(/.test(coreSource), false, 'no dynamic evaluation');
assert.ok(html.indexOf('Everything runs in your browser') > -1, 'privacy note');
