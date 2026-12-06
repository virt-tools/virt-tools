/* certificate renewal planner: replays all 31 catalog cases against a core that
   was cross-checked with a separate Python date model, then sweeps the day
   arithmetic against a civil-calendar oracle that never touches Date, and pins
   the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'certificate-renewal-planner';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* cert-renewal-core:start */';
const endMarker = '/* cert-renewal-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\.|fetch\(|localStorage|XMLHttpRequest/.test(core),
  'the core stays free of DOM, storage and network access');

const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = CertRenewalCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(catalog.tools.length, 2778, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2517, 'public tools');
assert.equal(entry.category, 'Security', 'category');
assert.equal(entry.subcategory, 'Planning', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.equal(entry.icon, '\u{1F4C6}', 'icon');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Security').length, 68, 'Security count');
assert.equal(entry.sources.length, 2, 'two sources');
assert.ok(entry.sources.some((source) => source.url === 'https://www.rfc-editor.org/rfc/rfc5280.html'), 'RFC 5280 source');
assert.ok(entry.sources.some((source) => source.url === 'https://cabforum.org/working-groups/server/baseline-requirements/requirements/'), 'CA/Browser Forum source');
assert.ok(entry.method && entry.method.length > 800, 'method explains the model');
assert.ok(entry.guidance && /not a certificate|validation|substitute/i.test(entry.guidance), 'guidance limits the claim');

const fixture = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/cert_renewal_planner_vectors.json'), 'utf8'));
assert.equal(entry.testCases.length, fixture.cases.length, 'catalog cases match the fixture');
assert.equal(fixture.cases.filter((c) => c.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'boundary').length, 9, 'nine boundary cases');
assert.equal(fixture.cases.filter((c) => c.kind === 'validation').length, 10, 'ten validation cases');

for (const item of fixture.cases) {
  const label = '[' + item.name + ']';
  if (item.expectedError) {
    assert.throws(() => C.calculate(item.input), (error) => error.message === item.expectedError,
      label + ' expected "' + item.expectedError + '"');
    continue;
  }
  const result = C.calculate(item.input);
  assert.equal(result.expiryText.slice(0, 10), item.expected.expiry, label + ' expiry');
  assert.equal(result.renewalText.slice(0, 10), item.expected.renewal, label + ' renewal');
  assert.equal(result.remainingDays, item.expected.remainingDays, label + ' remaining days');
  assert.equal(result.daysUntilRenewal, item.expected.daysUntilRenewal, label + ' days until renewal');
  assert.equal(result.effectiveLead, item.expected.effectiveLead, label + ' effective lead');
  assert.equal(result.clamped, item.expected.clamped, label + ' clamped');
  assert.equal(result.state, item.expected.state, label + ' state');
  assert.equal(result.headline, item.expected.headline, label + ' headline');
}

// ---- Independent civil-calendar oracle (Howard Hinnant's days-from-civil): no Date.
function daysFromCivil(year, month, day) {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
function civilFromDays(z) {
  const shifted = z + 719468;
  const era = Math.floor(shifted / 146097);
  const doe = shifted - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (month <= 2 ? 1 : 0), month, day];
}
function isoFromOrdinal(z) {
  return civilFromDays(z).map((part, index) => (index === 0 ? String(part).padStart(4, '0') : String(part).padStart(2, '0'))).join('-');
}
function roundHalfUp(value) {
  return Math.floor(value + 0.5);
}
const issues = ['1950-01-01', '2024-02-29', '2026-01-01', '2026-12-31', '2028-02-27', '2049-12-31', '2100-12-31'];
const lifetimes = [1, 2, 7, 28, 90, 365, 397, 825, 3650];
const leads = [0, 1, 7, 14, 30, 60];
const shares = [0.1, 1, 33.3, 50, 99.9];
const offsets = [-400, -1, 0, 1, 30, 59, 60, 89, 90, 91, 400, 2000];
let sweep = 0;
for (const issue of issues) {
  const [iy, im, id] = issue.split('-').map(Number);
  const issueOrdinal = daysFromCivil(iy, im, id);
  for (const lifetime of lifetimes) {
    for (const policy of ['lead', 'share']) {
      const triggers = policy === 'lead' ? leads : shares;
      for (const trigger of triggers) {
        const leadExact = policy === 'lead' ? trigger : lifetime * trigger / 100;
        const leadDays = roundHalfUp(leadExact);
        const clamped = leadDays > lifetime;
        const effectiveLead = clamped ? lifetime : leadDays;
        const expectedExpiry = isoFromOrdinal(issueOrdinal + lifetime);
        const expectedRenewal = isoFromOrdinal(issueOrdinal + lifetime - effectiveLead);
        for (const offset of offsets) {
          const asofOrdinal = issueOrdinal + offset;
          const asofYear = civilFromDays(asofOrdinal)[0];
          if (asofYear < 1950 || asofYear > 2100) continue;
          const asof = isoFromOrdinal(asofOrdinal);
          const result = C.calculate({ issued: issue, lifetime: String(lifetime), policy: policy, trigger: String(trigger), asof: asof });
          const label = '[' + issue + ' L' + lifetime + ' ' + policy + ' ' + trigger + ' asof ' + asof + ']';
          assert.equal(result.expiryText.slice(0, 10), expectedExpiry, label + ' expiry');
          assert.equal(result.renewalText.slice(0, 10), expectedRenewal, label + ' renewal');
          assert.equal(result.remainingDays, lifetime - offset, label + ' remaining');
          assert.equal(result.daysUntilRenewal, lifetime - effectiveLead - offset, label + ' until renewal');
          assert.equal(result.effectiveLead, effectiveLead, label + ' lead');
          assert.equal(result.clamped, clamped, label + ' clamped');
          sweep++;
        }
      }
    }
  }
}
assert.ok(sweep > 4000, 'sweep covered ' + sweep + ' combinations');

// ---- State boundaries.
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '90', policy: 'lead', trigger: '30', asof: '2026-04-01' }).state, 'due', 'the expiry day is still inside the renewal window');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '90', policy: 'lead', trigger: '30', asof: '2026-04-02' }).state, 'expired', 'the day after expiry is expired');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '90', policy: 'lead', trigger: '30', asof: '2025-12-31' }).state, 'future', 'a check before issuance is not yet valid');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '90', policy: 'lead', trigger: '30', asof: '2026-03-02' }).headline, 'Renewal due today', 'the renewal date itself says today');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '90', policy: 'lead', trigger: '30', asof: '2026-03-03' }).headline, 'Renewal due', 'a day later is simply due');
assert.equal(C.calculate({ issued: '2028-02-27', lifetime: '3', policy: 'lead', trigger: '1', asof: '2028-03-01' }).expiryText.slice(0, 10), '2028-03-01', 'a leap February adds a day');
assert.equal(C.calculate({ issued: '2026-03-01', lifetime: '10', policy: 'lead', trigger: '20', asof: '2026-03-01' }).clamped, true, 'a lead longer than the lifetime clamps');
assert.equal(C.calculate({ issued: '2026-03-01', lifetime: '10', policy: 'lead', trigger: '20', asof: '2026-03-01' }).effectiveLead, 10, 'the clamp keeps the whole lifetime');
assert.equal(C.calculate({ issued: '2026-05-01', lifetime: '90', policy: 'share', trigger: '33,3', asof: '2026-05-01' }).effectiveLead, 30, 'a decimal comma parses');
assert.equal(C.calculate({ issued: '2026-05-01', lifetime: '90', policy: 'share', trigger: '0.5', asof: '2026-05-01' }).effectiveLead, 0, 'a tiny share rounds to zero days');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '3650', policy: 'lead', trigger: '3650', asof: '2026-01-01' }).clamped, false, 'a lead equal to the lifetime is not clamped');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '3650', policy: 'lead', trigger: '3650', asof: '2026-01-01' }).effectiveLead, 3650, 'the whole lifetime as lead stays exact');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '10', policy: 'lead', trigger: '10', asof: '2026-01-01' }).clamped, false, 'a small lead equal to the lifetime is not clamped');
assert.equal(C.calculate({ issued: '2026-01-01', lifetime: '10', policy: 'lead', trigger: '9', asof: '2026-01-01' }).headline, 'Renew in 1 day', 'one day of overlap leaves one day before expiry');

// ---- Display helpers.
assert.equal(C.dateText(C.parseDate('2027-02-02', 'date')), '2027-02-02 (Tue)', 'weekday text');
assert.equal(C.daysBetween(C.parseDate('2026-02-28', 'a'), C.parseDate('2026-03-01', 'b')), 1, 'day differences ignore DST');
assert.equal(C.daysBetween(C.parseDate('2028-02-28', 'a'), C.parseDate('2028-03-01', 'b')), 2, 'a leap day is one day long');

// ---- Page contract.
assert.ok(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1.0">'), 'viewport meta');
assert.ok(html.includes('@media(max-width:520px)'), 'small-screen rule');
assert.ok(html.includes('min-height:44px'), '44 px controls');
assert.ok(html.includes('<label for="in-issued">'), 'issue date label');
assert.ok(html.includes('<label for="in-lifetime">'), 'lifetime label');
assert.ok(html.includes('<label for="in-policy">'), 'policy label');
assert.ok(html.includes('<label for="in-trigger" id="trigger-label">'), 'trigger label');
assert.ok(html.includes('<label for="in-asof">'), 'check date label');
assert.ok(html.includes('<button id="calculate" class="primary" type="submit">'), 'calculate button has a type');
assert.ok(html.includes('<button id="reset" type="button">'), 'reset button has a type');
assert.ok(html.includes('role="alert"'), 'errors are announced');
assert.ok(html.includes('aria-live="polite"'), 'results are announced');
assert.ok(!/https?:\/\//.test(html.slice(html.indexOf('<body')), 'no external URL in the page body'));
assert.ok(!/unsafe-eval|eval\(/.test(core), 'no eval in the core');

console.log(`certificate renewal planner: ${fixture.cases.length} catalog cases, ${sweep} oracle combinations, state boundaries and the page contract passed`);
