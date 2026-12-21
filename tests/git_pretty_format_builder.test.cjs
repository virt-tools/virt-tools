/* Regression checks for the git pretty-format builder: the shipped catalog cases,
   a differential run against the real git binary over formats, date styles, padding
   and truncation, the subject sanitiser, the relative-date thresholds, the refusal
   copy and the page's offline contract. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const slug = 'git-pretty-format-builder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const start = html.indexOf('/* gpf-core:start */');
const end = html.indexOf('/* gpf-core:end */');
assert.ok(start > -1 && end > start, 'gpf core markers missing');
const coreSource = html.slice(start, end + '/* gpf-core:end */'.length);
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(coreSource + '\nmodule.exports = GitFormatCore;', sandbox);
const C = sandbox.module.exports;

const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');

const plain = (value) => JSON.parse(JSON.stringify(value));
const render = (input) => plain(C.render(input));
const failure = (input) => {
  try {
    C.render(input);
  } catch (error) {
    return error.message;
  }
  return null;
};

// ---- Library surface.
assert.equal(C.MAX_FORMAT, 4000);
assert.deepEqual(Array.from(C.DATE_STYLES),
  ['default', 'short', 'iso', 'iso-strict', 'rfc', 'unix', 'raw', 'relative']);
for (const name of ['render', 'formatDate', 'relativeDate', 'sanitize']) {
  assert.equal(typeof C[name], 'function', name);
}

// ---- The catalog cases replay exactly.
let golden = 0;
let boundary = 0;
let validation = 0;
for (const testCase of record.testCases){
  const input = plain(testCase.input || {});
  if (testCase.expectedError !== undefined){
    validation += 1;
    assert.equal(failure(input), testCase.expectedError, testCase.name);
    continue;
  }
  const result = render(input);
  if (testCase.expected.text !== undefined) assert.equal(result.text, testCase.expected.text, testCase.name);
  const warnings = testCase.expected.warnings || [];
  assert.deepEqual(result.warnings, warnings, testCase.name);
  if (testCase.kind === 'boundary') boundary += 1;
  else golden += 1;
}
assert.ok(golden >= 10, 'golden cases');
assert.ok(boundary >= 6, 'boundary cases');
assert.ok(validation >= 2, 'validation cases');

// ---- The shipped default example renders for the sample commit.
const shipped = html.slice(html.indexOf('<textarea id="format"'), html.indexOf('</textarea>'));
const defaultFormat = shipped.slice(shipped.indexOf('>') + 1);
const shippedResult = render({ format: defaultFormat, dateStyle: 'default', now: 1797266700 });
assert.equal(shippedResult.text,
  '4d0a2c7 Fix: timezone/offset handling (v2) (Alice Adams, 2 years, 9 months ago)');
assert.deepEqual(shippedResult.warnings, []);

// ---- Colours travel with the text and reset clears them.
const coloured = render({ format: '%C(yellow)%h%Creset %s %C(red bold)body%Creset', now: 1797266700 });
assert.deepEqual(coloured.parts.map((part) => [part.text, part.color]), [
  ['4d0a2c7', 'yellow'],
  [' Fix: timezone/offset handling (v2) ', null],
  ['body', 'red bold']
]);
const unknownColour = render({ format: '%C(chartreuse)%h', now: 1797266700 });
assert.equal(unknownColour.text, '4d0a2c7');
assert.equal(unknownColour.warnings.length, 1);

// ---- Unmodelled placeholders stay literal and are named once.
const warned = render({ format: '%w(20)%s %m %ah %gD %G? %(decorate)', now: 1797266700 });
assert.equal(warned.text,
  '%w(20)Fix: timezone/offset handling (v2) %m %ah %gD %G? %(decorate)');
assert.equal(warned.warnings.length, 5, 'one warning per family');
assert.ok(warned.warnings.some((text) => text.includes('%w(')));
assert.ok(warned.warnings.some((text) => text.includes('%m')));
assert.ok(warned.warnings.some((text) => text.includes('%ah')));
assert.ok(warned.warnings.some((text) => text.includes('%(...)')));

// ---- Refusals.
assert.equal(failure({ format: '' }), 'Enter a commit format string to render.');
assert.equal(failure({ format: '   ' }), 'Enter a commit format string to render.');
assert.equal(failure({ format: 'x'.repeat(4001) }), 'A format is limited to 4000 characters.');
assert.equal(failure({ format: 'x'.repeat(4000) }), null);
assert.equal(failure({ format: '%h', dateStyle: 'human' }), 'Choose one of the listed --date styles.');
assert.equal(failure({ format: '%h', now: 'soon' }), 'The reference time must be a whole number of seconds.');
assert.equal(failure({ format: '%h', commit: { author: { date: 'yesterday' } } }),
  'The author date must be written as an ISO 8601 timestamp with an offset.');
assert.equal(failure({ format: '%h', commit: { committer: { date: '2024-13-01T00:00:00Z' } } }),
  'The committer date is not a valid calendar time.');

// ---- Relative dates follow git's thresholds.
const referenceNow = 1797266700;
const relative = [
  [-3600, 'in the future'],
  [5, '5 seconds ago'],
  [100, '2 minutes ago'],
  [7200, '2 hours ago'],
  [86400, '24 hours ago'],
  [3 * 86400, '3 days ago'],
  [20 * 86400, '3 weeks ago'],
  [200 * 86400, '7 months ago'],
  [1008 * 86400, '2 years, 9 months ago'],
  [3000 * 86400, '8 years ago']
];
for (const [offset, expected] of relative){
  assert.equal(C.relativeDate(referenceNow - offset, referenceNow), expected, 'offset ' + offset);
}
assert.equal(C.relativeDate(referenceNow - 364 * 86400, referenceNow), '12 months ago');
assert.equal(C.relativeDate(referenceNow - 1825 * 86400, referenceNow), '5 years ago');
assert.equal(C.relativeDate(referenceNow - 730 * 86400, referenceNow), '2 years ago');

// ---- A real git binary is the oracle when it is on PATH. The fixture runs in
// its own directory, so ambient GIT_* variables (set when this suite is called
// from a git hook) are stripped; otherwise git would act on the calling repo.
const ambient = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
let gitAvailable = true;
try {
  execFileSync('git', ['--version'], { stdio: 'ignore', env: ambient });
} catch {
  gitAvailable = false;
}

if (gitAvailable){
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpf-suite-'));
  const identity = {
    GIT_AUTHOR_NAME: 'Alice Adams', GIT_AUTHOR_EMAIL: 'alice.adams@example.com',
    GIT_COMMITTER_NAME: 'Bob Brown', GIT_COMMITTER_EMAIL: 'bob.brown@example.org',
    GIT_AUTHOR_DATE: '2024-03-11T07:00:00+02:00', GIT_COMMITTER_DATE: '2024-03-11T07:02:00+02:00'
  };
  const fixtureEnv = { ...ambient, ...identity };
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: fixtureEnv });
  try {
    git('init', '-q', '-b', 'main', dir);
    git('config', 'user.name', 'Fixture Bot');
    git('config', 'user.email', 'fixture@example.invalid');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'first\n');
    git('add', 'a.txt');
    git('-c', 'user.name=Root', '-c', 'user.email=root@example.invalid', 'commit', '-q',
      '--date=2024-01-02T03:04:05+00:00', '--author=Root <root@example.invalid>', '-m', 'root commit');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'second\n');
    git('commit', '-q', '-am', 'Fix: timezone/offset handling (v2)',
      '-m', "The formatter now keeps the author's own offset.",
      '-m', 'It also refuses a bare date without a zone.');
    git('tag', '-a', 'v1.2.0', '-m', 'release');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');

    const commit = {
      hash: git('rev-parse', 'HEAD').trim(),
      tree: git('rev-parse', 'HEAD^{tree}').trim(),
      parents: git('rev-list', '--parents', '-1', 'HEAD').trim().split(/\s+/).slice(1),
      refs: ['HEAD -> main', 'tag: v1.2.0', 'origin/main'],
      author: { name: 'Alice Adams', email: 'alice.adams@example.com', date: '2024-03-11T07:00:00+02:00' },
      committer: { name: 'Bob Brown', email: 'bob.brown@example.org', date: '2024-03-11T07:02:00+02:00' },
      subject: 'Fix: timezone/offset handling (v2)',
      body: "The formatter now keeps the author's own offset.\n\nIt also refuses a bare date without a zone."
    };
    const now = Math.floor(Date.now() / 1000);

    const formats = [
      '%H|%h|%T|%t|%P|%p',
      '%an|%aN|%ae|%aE|%al|%aL',
      '%cn|%cN|%ce|%cE|%cl|%cL',
      '%s%n%f%n%b',
      '%B',
      '[%d][%D]',
      '%e|%N',
      '100%% literal %x09 tab %x0a newline',
      '%<(12)%h|%>(12)%h|%><(12)%h|%><(11)%h',
      '%<(6,trunc)%s|%<(6,ltrunc)%s|%<(6,mtrunc)%s',
      'x%<(12)abc',
      '[%<(14)%h] %<(6)%an',
      '%<(4)%h|%<(3)%h|%<(2)%h',
      '%<(6,trunc)x%h|%<(6,ltrunc)x%h|%<(6,mtrunc)x%h',
      '%C(yellow)%h%Creset %s',
      '%Credred%Cgreen green%Cblue blue%Creset plain',
      '%ad|%cd',
      '%aD|%cD|%at|%ct|%ai|%ci|%aI|%cI|%as|%cs|%ar|%cr',
      '%q|%Q|%Z'
    ];
    for (const dateStyle of ['default', 'short', 'iso', 'iso-strict', 'rfc', 'unix', 'raw']){
      for (const format of formats){
        const expected = git('log', '-1', '--date=' + dateStyle, '--color=never',
          '--pretty=format:' + format);
        assert.equal(render({ format, dateStyle, commit, now }).text, expected,
          dateStyle + ' ' + JSON.stringify(format));
      }
    }

    // Padding and truncation sweep: every width, mode and truncation style.
    for (const mode of ['<', '>', '><']){
      for (let width = 1; width <= 16; width += 1){
        for (const trunc of ['', ',trunc', ',ltrunc', ',mtrunc']){
          const format = '%' + mode + '(' + width + trunc + ')%h';
          assert.equal(render({ format, commit, now }).text,
            git('log', '-1', '--pretty=format:' + format), format);
        }
      }
    }

    // The sanitiser agrees with git on awkward subjects.
    const subjects = [
      'Fix: timezone/offset handling (v2)',
      '  leading and trailing  ',
      'UPPER Case 42   multiple   spaces',
      'a/b\\c~d`e"f\'g<h>i|j?k*l:m',
      '---dashes---',
      'Ünïcode tèxt',
      'tab\tsep',
      'v1.2.3 release_notes-final',
      'emoji 🎉 party',
      'feat(scope)!: add x_y.z @user #1 [beta]',
      'dot.and_underscore-only'
    ];
    let counter = 0;
    for (const subject of subjects){
      counter += 1;
      fs.writeFileSync(path.join(dir, 's' + counter), String(counter));
      git('add', 's' + counter);
      git('-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-q',
        '--date=2024-01-01T00:00:00+00:00', '--author=T <t@e>', '-m', subject);
      assert.equal(C.sanitize(subject), git('log', '-1', '--pretty=format:%f'), subject);
    }

    // Relative dates against git at offsets safely inside a bucket.
    for (const offset of [30, 600, 5400, 432000, 2160000, 17280000, 95040000, 240000000]){
      const epoch = Math.floor(Date.now() / 1000) - offset;
      const dateText = new Date(epoch * 1000).toISOString().replace('Z', '+00:00');
      execFileSync('git', ['-c', 'user.name=R', '-c', 'user.email=r@example.invalid', 'commit', '-q',
        '--allow-empty', '-m', 'probe ' + offset],
      { cwd: dir, env: { ...fixtureEnv, GIT_AUTHOR_DATE: dateText, GIT_COMMITTER_DATE: dateText }, encoding: 'utf8' });
      assert.equal(C.relativeDate(epoch, Math.floor(Date.now() / 1000)),
        git('log', '-1', '--date=relative', '--pretty=format:%ad'), 'offset ' + offset);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- The page contract: one self-contained document, no network, labelled inputs.
assert.match(html, /<title>Git Pretty-Format Builder &mdash; Virtual Tools<\/title>/);
assert.match(html, /<meta name="description" content="[^"]+">/);
assert.match(html, /<script src="\/assets\/theme-init\.js"><\/script>/);
assert.match(html, /<link rel="stylesheet" href="\/assets\/style\.css">/);
assert.match(html, /<script src="\/assets\/app\.js"><\/script>/);
assert.match(html, /<h1>Git Pretty-Format Builder<\/h1>/);
assert.match(html, /<label for="format">/);
assert.match(html, /<label for="date">/);
assert.ok(!/on(click|input|change|submit)=/i.test(html), 'no inline handlers');
assert.ok(!/\bhttps?:\/\//.test(html), 'no external URLs in the page');
assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(html), 'no network calls');
assert.match(html, /id="out" aria-live="polite"/);
assert.match(html, /id="err" role="alert"/);
assert.match(html, /id="tok-table"/);
assert.match(html, /id="warn"/);
for (const style of ['default', 'short', 'iso', 'iso-strict', 'rfc', 'unix', 'raw', 'relative']){
  assert.ok(html.includes('value="' + style + '"'), 'date option ' + style);
}
assert.equal((html.match(/<option /g) || []).length, 8);
assert.ok(html.includes('does not model'), 'the note names the unmodelled placeholders');

// ---- The catalog record stays conservative and cites the manual.
assert.equal(record.category, 'Developer');
assert.equal(record.subcategory, 'Git');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.equal(record.reviewedAt, null);
assert.equal(record.sources.length, 1);
assert.equal(record.sources[0].url, 'https://git-scm.com/docs/git-log');
assert.ok(record.method.length > 600);
assert.ok(record.guidance.length > 120);

// ---- Totals move by exactly one and the category keeps growing.
assert.equal(catalog.tools.length, 3127, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2865, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Developer').length, 83, 'Developer count');
