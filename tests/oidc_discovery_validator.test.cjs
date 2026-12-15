/* OIDC discovery validator: member typing, required set, URL rules, issuer
   coherence, enum warnings, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'oidc-discovery-validator';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* oidc-core:start */';
const endMarker = '/* oidc-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.(?:getElementById|createElement|querySelector|body|head|write)\b|window\.[A-Za-z_]|localStorage/.test(core), 'the core stays free of DOM and storage access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = OidcCore;', sandbox);
const C = sandbox.module.exports;

const BASE = () => ({
  issuer: 'https://issuer.example.com',
  authorization_endpoint: 'https://issuer.example.com/authorize',
  token_endpoint: 'https://issuer.example.com/token',
  jwks_uri: 'https://issuer.example.com/jwks',
  response_types_supported: ['code'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['RS256']
});
const with_ = (over) => Object.assign(BASE(), over);
const without = (key) => { const doc = BASE(); delete doc[key]; return doc; };
const run = (doc, url) => C.analyze({ document: typeof doc === 'string' ? doc : JSON.stringify(doc), discoveryUrl: url || '' });
const fieldsOf = (items) => Array.from(items, (item) => item.field);
const failure = (doc, url) => {
  try { C.analyze({ document: typeof doc === 'string' ? doc : JSON.stringify(doc), discoveryUrl: url || '' }); }
  catch (error) { return error.message; }
  return null;
};

// ---- Exported contract.
assert.equal(C.WELL_KNOWN, '/.well-known/openid-configuration');
assert.equal(C.EMPTY_MESSAGE, 'Paste the JSON document from the discovery endpoint.');
assert.equal(C.PARSE_MESSAGE, 'That is not valid JSON.');
assert.equal(C.SHAPE_MESSAGE, 'The document must be a JSON object.');
assert.equal(C.URL_MESSAGE, 'The discovery URL must be an absolute https URL.');
assert.equal(C.FIELDS.length, 36, 'thirty-six known members');
assert.deepEqual(Array.from(C.RESPONSE_TYPES), ['code', 'id_token', 'token']);
assert.deepEqual(Array.from(C.RESPONSE_MODES), ['query', 'fragment', 'form_post']);
assert.deepEqual(Array.from(C.GRANT_TYPES), ['authorization_code', 'implicit', 'refresh_token']);
assert.deepEqual(Array.from(C.SUBJECT_TYPES), ['public', 'pairwise']);
assert.deepEqual(Array.from(C.PKCE_METHODS), ['plain', 'S256']);
const requiredNames = Array.from(C.FIELDS.filter((field) => field.level === 'required'), (field) => field.name);
assert.deepEqual(requiredNames.sort(), ['authorization_endpoint', 'id_token_signing_alg_values_supported', 'issuer',
  'jwks_uri', 'response_types_supported', 'subject_types_supported'].sort());
assert.equal(C.FIELDS.filter((field) => field.name === 'token_endpoint')[0].level, 'conditional');

// ---- A minimal required set is valid and quiet.
const minimal = run(BASE());
assert.equal(minimal.verdict, 'valid');
assert.equal(minimal.errors.length, 0);
assert.equal(minimal.warnings.length, 0);
assert.equal(minimal.issuer, 'https://issuer.example.com');
assert.ok(minimal.notes.some((line) => /No discovery URL/.test(line) || /was not checked/.test(line)));
assert.equal(minimal.rows.length, 36);
assert.equal(minimal.rows.filter((row) => row.state === 'missing').length, 29, 'seven required-ish members are set');

// ---- The shipped example is a valid document.
const example = JSON.parse(C.exampleDocument());
assert.equal(typeof C.exampleDocument(), 'string');
const exampleResult = run(C.exampleDocument());
assert.equal(exampleResult.verdict, 'valid');
assert.equal(exampleResult.errors.length, 0);
assert.equal(exampleResult.warnings.length, 0);
assert.equal(example.issuer, 'https://issuer.example.com');
assert.ok(!/https:\/\//.test(html), 'the page carries no literal external URL');

// ---- Required members are required, optional ones are not.
for (const field of C.FIELDS) {
  const doc = without(field.name);
  const result = run(doc);
  if (field.level === 'required' || field.name === 'token_endpoint') {
    assert.equal(result.errors.length, 1, 'missing ' + field.name + ' is one error');
    assert.deepEqual(fieldsOf(result.errors), [field.name]);
    assert.equal(result.verdict, 'invalid');
  } else {
    assert.equal(result.errors.length, 0, 'missing ' + field.name + ' is not an error');
  }
}

// ---- token_endpoint is conditional on the implicit-only case.
const implicitOnly = with_({ grant_types_supported: ['implicit'], response_types_supported: ['id_token', 'id_token token'] });
delete implicitOnly.token_endpoint;
const implicitResult = run(implicitOnly);
assert.equal(implicitResult.errors.length, 0);
assert.equal(implicitResult.verdict, 'valid');
assert.ok(implicitResult.notes.some((line) => /token_endpoint is not set/.test(line)));
const mixed = with_({ grant_types_supported: ['implicit', 'authorization_code'] });
delete mixed.token_endpoint;
assert.deepEqual(fieldsOf(run(mixed).errors), ['token_endpoint']);
assert.equal(failure('', ''), C.EMPTY_MESSAGE);
assert.equal(failure('   ', ''), C.EMPTY_MESSAGE);
assert.equal(failure('not json', ''), C.PARSE_MESSAGE);
assert.equal(failure('{"issuer":}', ''), C.PARSE_MESSAGE);
assert.equal(failure('[]', ''), C.SHAPE_MESSAGE);
assert.equal(failure('"text"', ''), C.SHAPE_MESSAGE);
assert.equal(failure(JSON.stringify(BASE()), 'not a url'), C.URL_MESSAGE);
assert.equal(failure(JSON.stringify(BASE()), 'http://issuer.example.com/.well-known/openid-configuration'), C.URL_MESSAGE);

// ---- URL rules.
for (const [field, value] of [
  ['issuer', 'http://issuer.example.com'],
  ['issuer', 'https://issuer.example.com?tenant=1'],
  ['issuer', 'https://issuer.example.com#fragment'],
  ['issuer', 'issuer.example.com'],
  ['authorization_endpoint', 'http://issuer.example.com/authorize'],
  ['token_endpoint', 'http://issuer.example.com/token'],
  ['jwks_uri', '/jwks'],
  ['userinfo_endpoint', 'http://issuer.example.com/userinfo']
]) {
  const result = run(with_({ [field]: value }));
  assert.ok(result.errors.length >= 1, field + ' accepted ' + value);
  assert.ok(fieldsOf(result.errors).includes(field), field + ' error names the member');
}
assert.equal(run(with_({ service_documentation: 'http://docs.example.com' })).warnings.length, 1);
assert.equal(run(with_({ service_documentation: 'http://docs.example.com' })).verdict, 'review');

// ---- Issuer coherence against the pasted discovery URL.
const appended = run(BASE(), 'https://issuer.example.com/.well-known/openid-configuration');
assert.equal(appended.errors.length, 0);
assert.ok(appended.notes.some((line) => /appended|matches the discovery URL/.test(line)));
const insertedDoc = with_({ issuer: 'https://issuer.example.com/tenant' });
const inserted = run(insertedDoc, 'https://issuer.example.com/.well-known/openid-configuration/tenant');
assert.equal(inserted.errors.length, 0);
assert.ok(inserted.notes.some((line) => /RFC 8414/.test(line)));
const mismatch = run(BASE(), 'https://other.example.com/.well-known/openid-configuration');
assert.equal(mismatch.verdict, 'invalid');
assert.deepEqual(fieldsOf(mismatch.errors), ['issuer']);
assert.ok(/expected https:\/\/issuer\.example\.com/.test(mismatch.errors[0].message));
const slash = run(with_({ issuer: 'https://issuer.example.com/' }), 'https://issuer.example.com/.well-known/openid-configuration');
assert.equal(slash.errors.length, 0);
assert.deepEqual(fieldsOf(slash.warnings), ['issuer']);
assert.ok(/trailing slash|ends with a slash/.test(slash.warnings[0].message));

// ---- Value rules.
assert.deepEqual(fieldsOf(run(with_({ id_token_signing_alg_values_supported: ['ES256'] })).errors),
  ['id_token_signing_alg_values_supported']);
assert.deepEqual(fieldsOf(run(with_({ scopes_supported: ['profile', 'email'] })).errors), ['scopes_supported']);
assert.equal(run(with_({ scopes_supported: ['openid', 'profile'] })).errors.length, 0);
assert.deepEqual(fieldsOf(run(with_({ token_endpoint_auth_signing_alg_values_supported: ['none'] })).errors),
  ['token_endpoint_auth_signing_alg_values_supported']);
assert.deepEqual(fieldsOf(run(with_({ response_types_supported: ['code code'] })).errors), ['response_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ response_types_supported: [] })).errors), ['response_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ response_types_supported: 'code' })).errors), ['response_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ subject_types_supported: ['public', 'public'] })).errors), ['subject_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ claims_parameter_supported: 'true' })).errors), ['claims_parameter_supported']);
assert.deepEqual(fieldsOf(run(with_({ response_types_supported: ['code', 'device'] })).warnings), ['response_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ subject_types_supported: ['public', 'tenant'] })).warnings), ['subject_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ grant_types_supported: ['authorization_code', 'urn:ietf:params:oauth:grant-type:device_code'] })).warnings),
  ['grant_types_supported']);
assert.deepEqual(fieldsOf(run(with_({ request_object_signing_alg_values_supported: ['ES256'] })).warnings),
  ['request_object_signing_alg_values_supported']);
assert.equal(run(with_({ request_object_signing_alg_values_supported: ['none', 'RS256'] })).warnings.length, 0);
assert.deepEqual(fieldsOf(run(with_({ code_challenge_methods_supported: ['plain'] })).warnings),
  ['code_challenge_methods_supported']);
assert.equal(run(with_({ code_challenge_methods_supported: ['plain', 'S256'] })).warnings.length, 0);
assert.deepEqual(fieldsOf(run(with_({ id_token_signing_alg_values_supported: ['RS256', 'none'] })).warnings),
  ['id_token_signing_alg_values_supported']);

// ---- Additional members are allowed and counted.
const extra = run(with_({ end_session_endpoint: 'https://issuer.example.com/logout', x_vendor: { a: 1 } }));
assert.equal(extra.errors.length, 0);
assert.deepEqual(Array.from(extra.additional), ['end_session_endpoint', 'x_vendor']);
assert.equal(extra.counts.additional, 2);
assert.ok(extra.notes.some((line) => /Additional members/.test(line)));

// ---- Verdict precedence: errors beat warnings.
const both = run(with_({ scopes_supported: ['profile'], subject_types_supported: ['public', 'tenant'] }));
assert.equal(both.verdict, 'invalid');
assert.equal(both.counts.errors, 1);
assert.equal(both.counts.warnings, 1);

// ---- The catalog record matches the page and every catalog case replays.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const records = catalog.tools.filter((tool) => tool.slug === slug);
assert.equal(records.length, 1, 'exactly one catalog record');
const record = records[0];
assert.equal(record.name, 'OIDC Discovery Validator');
assert.equal(record.category, 'Security');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.ok(Array.isArray(record.sources) && record.sources.length === 4, 'four sources');
for (const source of record.sources) {
  assert.ok(source.title && source.title.length > 20, 'source title is specific');
  assert.ok(/^https:\/\//.test(source.url), 'source URL is https');
}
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
assert.equal(catalog.tools.length, 2985, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2723, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 76, 'Security count');

const kinds = { golden: 0, boundary: 0, validation: 0 };
for (const testCase of record.testCases) {
  kinds[testCase.kind] += 1;
  const input = testCase.input;
  if (testCase.expected.error) {
    assert.equal(failure(input.document, input.discoveryUrl || ''), testCase.expected.error, testCase.name);
    continue;
  }
  const result = run(input.document, input.discoveryUrl || '');
  assert.equal(result.verdict, testCase.expected.verdict, testCase.name + ': verdict');
  assert.equal(result.counts.errors, testCase.expected.errors, testCase.name + ': errors');
  assert.equal(result.counts.warnings, testCase.expected.warnings, testCase.name + ': warnings');
}
assert.deepEqual(kinds, { golden: 8, boundary: 4, validation: 18 }, 'case mix');

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 8, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['document', 'discovery-url']) {
  assert.ok(new RegExp('<label[^>]*for="' + id + '"').test(html), 'control has a visible label: ' + id);
}
assert.ok(/<textarea id="document"/.test(html), 'the document is pasted into a textarea');
assert.ok(/<input id="discovery-url" type="url"/.test(html), 'the discovery URL is an optional url input');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/role="status"/.test(html), 'the submit result is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:46px/.test(html), 'inputs keep a touch-sized target');
assert.ok(/min-height:44px/.test(html), 'buttons keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/createElement\("details"\)/.test(html), 'the member checklist can be expanded');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no literal external URL');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(html.split('').every((character) => character.charCodeAt(0) < 128), 'the page source stays ASCII');

console.log('oidc discovery validator: 36 member rules, ' + record.testCases.length
  + ' catalog cases (8 golden, 4 boundary, 18 validation) and the page contract pass');
