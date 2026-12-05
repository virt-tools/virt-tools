/* TLSA / DANE record builder: catalog replay, an independent DER and digest
   reference, RFC 6698 and RFC 7671 validation, and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const nodeCrypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const slug = 'tlsa-dane-record-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tlsa-core:start */';
const endMarker = '/* tlsa-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {}, atob, crypto: globalThis.crypto };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TlsaCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'the catalog carries the tool record');

const EC_PEM = `-----BEGIN CERTIFICATE-----
MIIBojCCAUigAwIBAgIUPVacx1kEsysXsRPameqRELtZq98wCgYIKoZIzj0EAwIw
GTEXMBUGA1UEAwwOZWMuZXhhbXBsZS5jb20wHhcNMjYxMjAxMTQ0ODU5WhcNNDYx
MTI2MTQ0ODU5WjAZMRcwFQYDVQQDDA5lYy5leGFtcGxlLmNvbTBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABCAvr3MaNW4sDY5tZTSypuzHVmy/XG//ERjtfTg76q2q
3mWJCdKB3jk0i+BmZu+zETLtFmkRx0rjJyCbBpxymi+jbjBsMB0GA1UdDgQWBBSD
bfyoE/PDvhQuoX4WA6RWD+xacDAfBgNVHSMEGDAWgBSDbfyoE/PDvhQuoX4WA6RW
D+xacDAPBgNVHRMBAf8EBTADAQH/MBkGA1UdEQQSMBCCDmVjLmV4YW1wbGUuY29t
MAoGCCqGSM49BAMCA0gAMEUCIBgcKqAOUKtSoegCJf7A8DSi/fuwbYrWVPmStdzv
ekPAAiEA1jWu+Sig3EJt/wqerl2e1ykZB3wqFWe1P+ThFY+krMo=
-----END CERTIFICATE-----`;

const RSA_PEM = `-----BEGIN CERTIFICATE-----
MIIDMTCCAhmgAwIBAgIUSifLg0qMPvqws0ucMJ7XaIxTMYAwDQYJKoZIhvcNAQEL
BQAwGjEYMBYGA1UEAwwPcnNhLmV4YW1wbGUuY29tMB4XDTI2MTIwMTE0NDg1OVoX
DTQ2MTEyNjE0NDg1OVowGjEYMBYGA1UEAwwPcnNhLmV4YW1wbGUuY29tMIIBIjAN
BgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAz25SvGPlonD3B0iuW3ALzqNqVVNS
kghdqz/Pe4MzmRY3PHNX7C7HgSkDviOsRn9pKaWyRNEl4gRb3mLzImnzrCxCJglB
a5Pbaat6s3TY/LW07lyJUQjCGq4M7croqLp4z8f0foLM76QTyTagwAo/sOIWe9NH
sK8fMBIgM/xf/TszTZwJIxM8CIxd6SwUUhbHYatEyYkiqFn/uHR/h2MvU+CivSsW
szgke3MWJ0pOzI4u80T7YtB6fsBfDKt/jJWhPYoi5aZhtyUCYA9P4PlXAdGTbOJk
Ny7mS456aYuRgraCxdgf0nGo4ZzjybbvbxjBaq2C11n4WaKjis0PBTyaLwIDAQAB
o28wbTAdBgNVHQ4EFgQU/sgPaIdI660Uy5ZjCMEvmyoLRYYwHwYDVR0jBBgwFoAU
/sgPaIdI660Uy5ZjCMEvmyoLRYYwDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzAR
gg9yc2EuZXhhbXBsZS5jb20wDQYJKoZIhvcNAQELBQADggEBABpveVbCP5TQ3bbC
XgEOeetZk5+W+0oG8BiWC/jOz73x9x9zJ4Ri4rynCOvphAK+ndW8nZjoMunUfDx1
JiyXJg4zidISeifg3Beyvib4Bof88fboXsGRoko2IuC5L0pH/3BMYvH46AE5IIuf
C3FrCuneZYGr7VEEItOrWDI0uFqar9lheEepxlglXPJWDi68uGw9AeCWpkQtCFaH
VAEjkfrOY0nAaIYgkFtnpVizXjjEDv2o9Y8tz2xh9zZOpCOTpe2hK9eKPvmoQFhu
rbXSdyfOYiHDJ7ffoQhPar9A93G6xz/yQsN7a7DjT8dcqWHndRwW0YiZ+G5Q7nuE
a7jeAG4=
-----END CERTIFICATE-----`;

const hex = (bytes) => Buffer.from(bytes).toString('hex').toUpperCase();
const base = { certificate: EC_PEM, usage: '3', selector: '1', matching: '1', port: '443', transport: 'tcp', host: 'ec.example.com' };

(async () => {
  // ---- Exported contract.
  assert.deepEqual(plain(C.USAGES), { 0: 'PKIX-TA', 1: 'PKIX-EE', 2: 'DANE-TA', 3: 'DANE-EE' });
  assert.deepEqual(plain(C.SELECTORS), { 0: 'Cert', 1: 'SPKI' });
  assert.deepEqual(plain(C.MATCHING), { 0: 'Full', 1: 'SHA2-256', 2: 'SHA2-512' });
  assert.deepEqual(plain(C.TRANSPORTS), ['tcp', 'udp', 'sctp']);
  assert.equal(C.LIMITS.portMin, 1);
  assert.equal(C.LIMITS.portMax, 65535);
  assert.equal(C.toHex(new Uint8Array([0, 15, 171, 255])), '000FABFF');
  assert.equal(typeof C.MESSAGES.certKey, 'string');
  assert.equal(C.run, C.build, 'run aliases build');
  assert.deepEqual(plain(Object.keys(C)).sort(), ['LIMITS', 'MATCHING', 'MATCHING_TEXT', 'MESSAGES', 'SELECTORS',
    'SELECTOR_TEXT', 'TRANSPORTS', 'USAGES', 'USAGE_TEXT', 'build', 'parseCertificate', 'run', 'toHex']);

  // ---- Catalog cases replay.
  for (const testCase of record.testCases) {
    if (testCase.expectedError) {
      let message = null;
      try { await C.build(testCase.input); } catch (error) { message = error.message; }
      assert.equal(message, testCase.expectedError, testCase.name);
      continue;
    }
    const result = plain(await C.build(testCase.input));
    for (const key of Object.keys(testCase.expected)) {
      assert.deepEqual(result[key], testCase.expected[key], testCase.name + ': ' + key);
    }
    assert.equal(result.rdata, result.usage + ' ' + result.selector + ' ' + result.matching + ' ' + result.hex,
      testCase.name + ': RDATA field order');
    assert.equal(result.zoneLine, result.zoneOwner + ' IN TLSA ' + result.rdata, testCase.name + ': zone line');
    assert.match(result.hex, /^[0-9A-F]+$/, testCase.name + ': upper-case hex');
    assert.equal(result.dataBytes * 2, result.hex.length, testCase.name + ': data length matches the hex');
  }

  // ---- Independent DER and digest reference: Node's own X.509 parser.
  for (const [label, pem, host] of [['EC P-256', EC_PEM, 'ec.example.com'], ['RSA 2048', RSA_PEM, 'rsa.example.com']]) {
    const x509 = new nodeCrypto.X509Certificate(pem);
    const parsed = C.parseCertificate(pem);
    assert.equal(hex(parsed.der), hex(x509.raw), label + ': the walker uses the whole certificate DER');
    assert.equal(hex(parsed.spki), hex(x509.publicKey.export({ type: 'spki', format: 'der' })), label + ': SPKI bytes');
    assert.equal(parsed.blocks, 1, label + ': one PEM block');

    for (const usage of [0, 1, 2, 3]) {
      for (const selector of [0, 1]) {
        for (const matching of [0, 1, 2]) {
          const result = plain(await C.build({ ...base, certificate: pem, host, usage: String(usage), selector: String(selector), matching: String(matching) }));
          const selected = selector === 0 ? x509.raw : x509.publicKey.export({ type: 'spki', format: 'der' });
          const expectedHex = matching === 0 ? hex(selected)
            : matching === 1 ? nodeCrypto.createHash('sha256').update(selected).digest('hex').toUpperCase()
              : nodeCrypto.createHash('sha512').update(selected).digest('hex').toUpperCase();
          assert.equal(result.hex, expectedHex, label + ': ' + usage + ' ' + selector + ' ' + matching);
          assert.equal(result.spkiSha256, nodeCrypto.createHash('sha256').update(x509.publicKey.export({ type: 'spki', format: 'der' })).digest('hex').toUpperCase());
          assert.equal(result.certSha256, nodeCrypto.createHash('sha256').update(x509.raw).digest('hex').toUpperCase());
        }
      }
    }
  }

  // ---- OpenSSL-derived constants, independent of both implementations above.
  const ecSpki = await C.build(base);
  assert.equal(ecSpki.hex, '088AB253F2530546F262A1DC99934054123C0B67237E02D8C026568492C8D0FA');
  assert.equal(ecSpki.certSha256, '347E6BD78FE9853D27818E9B4FA91DDD9666CFEEDB0163BB7EEC447F9DD25351');
  const ecCert512 = await C.build({ ...base, selector: '0', matching: '2' });
  assert.equal(ecCert512.hex, '9021B208D31E6522F3C25792B76481A7096FD69631AB4B9600DE20D075DCC1697DAEEEADCE9D3959C20935CB28C62D76D81416B43A6B1DE7A29D64B51CF59D29');
  const rsaCert = await C.build({ ...base, certificate: RSA_PEM, host: 'rsa.example.com', selector: '0' });
  assert.equal(rsaCert.hex, '3721DFEDE8B1436A92508BAE3FDDA6ACD70227BA287945FD51AF186EDA4E2812');
  assert.equal(rsaCert.selectedBytes, 821);

  // ---- PEM handling.
  const crlf = await C.build({ ...base, certificate: EC_PEM.replace(/\n/g, '\r\n') });
  assert.equal(crlf.hex, ecSpki.hex, 'CRLF PEM accepted');
  const indented = await C.build({ ...base, certificate: '   \n  ' + EC_PEM.split('\n').join('\n   ') + '  \n\n' });
  assert.equal(indented.hex, ecSpki.hex, 'leading and inner whitespace tolerated');
  const twoBlocks = await C.build({ ...base, certificate: EC_PEM + '\n' + RSA_PEM });
  assert.equal(twoBlocks.blocks, 2, 'both blocks counted');
  assert.equal(twoBlocks.hex, ecSpki.hex, 'the first block is used');
  assert.ok(twoBlocks.warnings.some((text) => text.startsWith('Only the first certificate block')), 'the extra block is reported');

  // ---- Owner names, warnings and the RFC 7671 combinations.
  const spkiTa = await C.build({ ...base, usage: '2' });
  assert.ok(spkiTa.warnings.some((text) => text.includes('section 5.2.1')), 'DANE-TA with SPKI is flagged');
  const certTa = await C.build({ ...base, usage: '2', selector: '0' });
  assert.deepEqual(plain(certTa.warnings), [], 'DANE-TA with Cert is not flagged');
  const pkix = await C.build({ ...base, usage: '1' });
  assert.ok(pkix.warnings.some((text) => text.includes('section 4')), 'PKIX usage is flagged');
  const sha512 = await C.build({ ...base, matching: '2' });
  assert.ok(sha512.warnings.some((text) => text.includes('SHA2-512')), 'a lone SHA2-512 record is flagged');
  const full = await C.build({ ...base, matching: '0' });
  assert.ok(full.warnings.some((text) => text.includes('Full(0)')), 'Full matching is flagged');
  const port = await C.build({ ...base, port: '587', transport: 'tcp' });
  assert.ok(port.warnings.some((text) => text.includes('port 587 over tcp')), 'a non-443 port is flagged');
  const upperHost = await C.build({ ...base, host: 'EC.Example.COM.' });
  assert.equal(upperHost.owner, '_443._tcp.ec.example.com');
  assert.equal(upperHost.zoneOwner, '_443._tcp.ec.example.com.');
  assert.deepEqual(plain(upperHost.warnings), []);
  const udp = await C.build({ ...base, port: '853', transport: 'udp' });
  assert.equal(udp.owner, '_853._udp.ec.example.com');
  assert.ok(udp.warnings.some((text) => text.includes('port 853 over udp')));

  // ---- Refusals that never reach the certificate.
  const refusal = async (inputs) => {
    try { await C.build({ ...base, ...inputs }); } catch (error) { return error.message; }
    throw new Error('expected a refusal for ' + JSON.stringify(inputs));
  };
  assert.equal(await refusal({ host: '192.168.0.1' }), 'Publish the record under a domain name, not the IP address "192.168.0.1".');
  assert.equal(await refusal({ host: '[2001:db8::1]' }), 'Publish the record under a domain name, not the IP address "[2001:db8::1]".');
  assert.equal(await refusal({ host: '2001:db8::1' }), 'Publish the record under a domain name, not the IP address "2001:db8::1".');
  assert.equal(await refusal({ host: 'example..com' }), 'Host name label "" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');
  assert.equal(await refusal({ host: '-bad.example.com' }), 'Host name label "-bad" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');
  assert.equal(await refusal({ host: '_443._tcp.example.com' }), 'Host name label "_443" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');
  assert.equal(await refusal({ port: '44 3' }), 'The port must be a whole number, not "44 3".');
  const paddedPort = await C.build({ ...base, port: '0443' });
  assert.equal(paddedPort.owner, '_443._tcp.ec.example.com', 'a zero-padded port is normalised');
  assert.equal(await refusal({ certificate: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----' }), 'The certificate DER ends early; the base64 body looks truncated.');
  assert.equal(await refusal({ certificate: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\ntrailing text' }), 'The certificate DER ends early; the base64 body looks truncated.');

  // ---- A 63-character host label is the documented maximum.
  const longLabel = 'a'.repeat(63) + '.example';
  const longHost = await C.build({ ...base, host: longLabel });
  assert.equal(longHost.owner, '_443._tcp.' + longLabel);
  assert.equal(await refusal({ host: 'a'.repeat(64) + '.example' }), 'Host name label "' + 'a'.repeat(64) + '" must be 1 to 63 letters, digits or hyphens and cannot start or end with a hyphen.');

  // ---- Catalog totals and the category this tool joins.
  assert.equal(catalog.tools.length, 2727, 'catalog records');
  assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2466, 'public tools');
  assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 66, 'Security count');

  // ---- Catalog metadata and uniqueness.
  assert.equal(record.name, 'TLSA / DANE Record Builder');
  assert.equal(record.category, 'Security');
  assert.equal(record.risk, 'low');
  assert.equal(record.maturity, 'draft');
  assert.equal(record.reviewedAt, null);
  assert.equal(record.listed, true);
  assert.ok(record.description.includes('locally in your browser'));
  assert.ok(record.tags.includes('dane') && record.tags.includes('tlsa') && record.tags.includes('dnssec'));
  assert.equal(record.sources.length, 2, 'two primary references');
  assert.deepEqual(record.sources.map((source) => source.url), [
    'https://www.rfc-editor.org/rfc/rfc6698.html',
    'https://www.rfc-editor.org/rfc/rfc7671.html',
  ]);
  assert.ok(record.method.includes('RFC 6698') && record.method.includes('RFC 7671'), 'the method cites both RFCs');
  assert.ok(record.method.includes('does not sign or publish DNS'), 'the limits are documented');
  assert.equal(record.testCases.length, 28, 'catalog case count');
  assert.equal(record.testCases.filter((testCase) => testCase.kind === 'golden').length, 8);
  assert.equal(record.testCases.filter((testCase) => testCase.kind === 'boundary').length, 3);
  assert.equal(record.testCases.filter((testCase) => testCase.kind === 'validation').length, 17);

  const owners = [];
  for (const name of [record.name, ...record.aliases]) owners.push(name.toLowerCase());
  assert.equal(new Set(owners).size, owners.length, 'aliases are unique');
  for (const tool of catalog.tools) {
    if (tool.slug === slug) continue;
    const others = [tool.slug, tool.name, ...(tool.aliases || [])].map((value) => String(value).toLowerCase());
    for (const name of owners) assert.ok(!others.includes(name), name + ' is unique to this tool');
  }

  // ---- Page contract.
  assert.ok(/<h1>TLSA \/ DANE Record Builder<\/h1>/.test(html), 'heading');
  assert.ok(/<form id="tlsa-form" novalidate>/.test(html), 'form');
  for (const id of ['certificate', 'usage', 'selector', 'matching', 'port', 'transport', 'host', 'err', 'run',
    'status', 'out', 'headline', 'facts', 'warnings', 'rdata-out', 'zone-out', 'prints-out', 'method']) {
    assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
  }
  for (const label of ['Certificate (PEM)', 'Certificate usage', 'Selector', 'Matching type', 'Port', 'Transport', 'Host name']) {
    assert.ok(html.includes('>' + label + '</label>'), 'label: ' + label);
  }
  assert.ok(/<option value="3" selected>3 &mdash; DANE-EE/.test(html), 'the usage defaults to DANE-EE');
  assert.ok(/<option value="1" selected>1 &mdash; SPKI/.test(html), 'the selector defaults to SPKI');
  assert.ok(/<option value="1" selected>1 &mdash; SHA2-256/.test(html), 'the matching type defaults to SHA2-256');
  assert.ok(/<input id="port"[^>]*value="443"/.test(html), 'the port defaults to 443');
  assert.ok(/<option value="tcp" selected>tcp<\/option>/.test(html), 'the transport defaults to tcp');
  assert.ok(/<button type="submit" id="run">Build the TLSA record<\/button>/.test(html), 'submit button');
  assert.ok(/aria-live="polite"/.test(html), 'results are announced');
  assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
  assert.ok(/RFC 6698/.test(html) && /RFC 7671/.test(html), 'the method note cites both standards');
  assert.ok(/DNSSEC-signed/.test(html), 'the method note states the DNSSEC requirement');
  assert.ok(/SubjectPublicKeyInfo/.test(html), 'the method note explains the selector');
  assert.ok(!/<script[^>]+src="https?:/.test(html), 'no off-site scripts');
  assert.ok(!/<(?:img|iframe|link)[^>]+(?:src|href)="https?:/.test(html), 'no off-site resources');
  assert.ok(!/\b(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/.test(html), 'no network calls');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
  assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
  assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(html), 'nothing is stored');

  const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate element ids: ' + ids.filter((id, index) => ids.indexOf(id) !== index).join(','));

  console.log(slug + ': ' + record.testCases.length + ' catalog cases, 48 independent DER and digest combinations, openssl constants and the page contract passed');
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
