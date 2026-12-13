/* Avro schema compatibility: the specification's resolution rules replayed, an
   independent set-based model for flat records, the shipped example, catalog
   cases, refusals and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'avro-schema-compatibility-checker';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* avro-schema-compatibility-core:start */';
const endMarker = '/* avro-schema-compatibility-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|fetch\(|localStorage|navigator\./.test(core), 'the core stays free of DOM and network access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = AvroCompatCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (writer, reader) => plain(C.solve({ writer: writer, reader: reader }));
const failure = (writer, reader) => {
  try { C.solve({ writer: writer, reader: reader }); } catch (error) { return error.message; }
  return null;
};

// ---- Fixture builders: schemas are written the way a user pastes them.
const record = (name, fields) => JSON.stringify({ type: 'record', name: name, fields: fields });
const field = (name, type, extra) => Object.assign({ name: name, type: type }, extra || {});
const enumSchema = (name, symbols, extra) => JSON.stringify(Object.assign({ type: 'enum', name: name, symbols: symbols }, extra || {}));
const fixedSchema = (name, size) => JSON.stringify({ type: 'fixed', name: name, size: size });

// ---- Hand-derived results straight from the resolution section of the
// specification: fields match by name, the promotion table, defaults,
// ignored writer fields, enum symbols, fixed size and unions.
const cases = [
  {
    name: 'identical records',
    writer: record('User', [field('id', 'string'), field('age', 'int')]),
    reader: record('User', [field('id', 'string'), field('age', 'int')]),
    expect: { verdict: 'compatible', read: 2, defaults: 0, ignored: 0, promotions: 0, errors: 0, readerFields: 2 }
  },
  {
    name: 'reader adds a field with a default',
    writer: record('User', [field('id', 'string')]),
    reader: record('User', [field('id', 'string'), field('age', 'int', { default: 0 })]),
    expect: { verdict: 'compatible', read: 1, defaults: 1, ignored: 0, promotions: 0, errors: 0, readerFields: 2 }
  },
  {
    name: 'reader adds a field without a default',
    writer: record('User', [field('id', 'string')]),
    reader: record('User', [field('id', 'string'), field('age', 'int')]),
    expect: { verdict: 'incompatible', read: 1, defaults: 0, ignored: 0, promotions: 0, errors: 1 }
  },
  {
    name: 'writer field the reader lacks is skipped',
    writer: record('User', [field('id', 'string'), field('legacy', 'long')]),
    reader: record('User', [field('id', 'string')]),
    expect: { verdict: 'compatible', read: 1, defaults: 0, ignored: 1, promotions: 0, errors: 0 }
  },
  {
    name: 'int promoted to double',
    writer: record('User', [field('n', 'int')]),
    reader: record('User', [field('n', 'double')]),
    expect: { verdict: 'compatible', read: 1, promotions: 1 }
  },
  {
    name: 'long not read as int',
    writer: record('User', [field('n', 'long')]),
    reader: record('User', [field('n', 'int')]),
    expect: { verdict: 'incompatible', read: 0, errors: 1 }
  },
  {
    name: 'string promoted to bytes',
    writer: record('Blob', [field('b', 'string')]),
    reader: record('Blob', [field('b', 'bytes')]),
    expect: { verdict: 'compatible', read: 1, promotions: 1 }
  },
  {
    name: 'enum symbol missing without a default',
    writer: enumSchema('Currency', ['USD', 'EUR']),
    reader: enumSchema('Currency', ['USD']),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'enum symbol missing with a reader default',
    writer: enumSchema('Currency', ['USD', 'EUR']),
    reader: enumSchema('Currency', ['USD'], { default: 'USD' }),
    expect: { verdict: 'compatible', errors: 0 }
  },
  {
    name: 'fixed size mismatch',
    writer: fixedSchema('Md5', 16),
    reader: fixedSchema('Md5', 8),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'record name mismatch',
    writer: record('OldName', [field('a', 'int')]),
    reader: record('NewName', [field('a', 'int')]),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'reader type alias maps the old name',
    writer: record('shop.OldOrder', [field('a', 'int')]),
    reader: JSON.stringify({ type: 'record', name: 'shop.NewOrder', aliases: ['OldOrder'], fields: [field('a', 'int')] }),
    expect: { verdict: 'compatible', read: 1, errors: 0 }
  },
  {
    name: 'reader field alias maps the old field',
    writer: record('User', [field('user_name', 'string')]),
    reader: record('User', [field('name', 'string', { aliases: ['user_name'] })]),
    expect: { verdict: 'compatible', read: 1, errors: 0 }
  },
  {
    name: 'writer union branch with no reader branch',
    writer: JSON.stringify(['null', 'int', 'string']),
    reader: JSON.stringify(['null', 'int']),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'reader union picks the matching branch',
    writer: JSON.stringify('int'),
    reader: JSON.stringify(['null', 'long']),
    expect: { verdict: 'compatible', read: 1, promotions: 1 }
  },
  {
    name: 'array items promoted',
    writer: record('Tags', [field('tags', { type: 'array', items: 'int' })]),
    reader: record('Tags', [field('tags', { type: 'array', items: 'long' })]),
    expect: { verdict: 'compatible', read: 1, promotions: 1, errors: 0 }
  },
  {
    name: 'map values not readable',
    writer: record('Scores', [field('scores', { type: 'map', values: 'double' })]),
    reader: record('Scores', [field('scores', { type: 'map', values: 'int' })]),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'nested record with a defaulted reader field',
    writer: record('Outer', [field('inner', { type: 'record', name: 'Inner', fields: [field('a', 'int')] })]),
    reader: record('Outer', [field('inner', { type: 'record', name: 'Inner', fields: [field('a', 'long'), field('b', 'string', { default: 'x' })] })]),
    expect: { verdict: 'compatible', read: 1, defaults: 1, promotions: 1, errors: 0, readerFields: 2, rows: ['inner.a:Read', 'inner.b:Reader default'] }
  },
  {
    name: 'recursive record resolves once',
    writer: record('LongList', [field('value', 'long'), field('next', ['null', 'LongList'])]),
    reader: record('LongList', [field('value', 'long'), field('next', ['null', 'LongList'])]),
    expect: { verdict: 'compatible', read: 2, errors: 0 }
  },
  {
    name: 'decimal precision mismatch',
    writer: JSON.stringify({ type: 'bytes', logicalType: 'decimal', precision: 4, scale: 2 }),
    reader: JSON.stringify({ type: 'bytes', logicalType: 'decimal', precision: 6, scale: 2 }),
    expect: { verdict: 'incompatible', errors: 1 }
  },
  {
    name: 'decimal precision and scale agree',
    writer: JSON.stringify({ type: 'bytes', logicalType: 'decimal', precision: 4, scale: 2 }),
    reader: JSON.stringify({ type: 'bytes', logicalType: 'decimal', precision: 4, scale: 2 }),
    expect: { verdict: 'compatible', read: 1, errors: 0 }
  }
];

for (const testCase of cases) {
  const result = run(testCase.writer, testCase.reader);
  for (const [key, value] of Object.entries(testCase.expect)) {
    if (key === 'rows') {
      assert.equal(result.rows.map((row) => row.path + ':' + row.outcome).join('|'), value.join('|'), testCase.name + ' rows');
      continue;
    }
    assert.equal(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- The shipped example: an int amount read as a double, an extra reader
// enum symbol covered by the enum default, and a defaulted channel field.
const exampleBlock = (name) => {
  const match = new RegExp('var ' + name + ' = (\\[[\\s\\S]*?\\])\\.join\\("\\\\n"\\);').exec(html);
  assert.ok(match, name + ' example missing');
  return vm.runInNewContext(match[1]).join('\n');
};
const EXAMPLE_WRITER = exampleBlock('WRITER');
const EXAMPLE_READER = exampleBlock('READER');
const example = run(EXAMPLE_WRITER, EXAMPLE_READER);
assert.equal(example.verdict, 'compatible', 'the shipped example is compatible');
assert.equal(example.readerFields, 5, 'reader fields in the example');
assert.equal(example.read, 4, 'fields read from the writer');
assert.equal(example.defaults, 1, 'one reader default');
assert.equal(example.promotions, 1, 'one promotion');
assert.equal(example.ignored, 0, 'nothing skipped');
assert.equal(example.rows.map((row) => row.path + ':' + row.outcome).join('|'),
  'id:Read|amount:Read|currency:Read|note:Read|channel:Reader default', 'example rows');
assert.ok(!example.notes.some((note) => /maps the writer symbol/.test(note)), 'no symbol is missing in the example');

// ---- Independent model for flat records: set arithmetic over field names and
// the promotion table transcribed from the specification, no recursion.
const PROMOTE = { int: ['long', 'float', 'double'], long: ['float', 'double'], float: ['double'], string: ['bytes'], bytes: ['string'] };
function flatModel(writerFields, readerFields) {
  const writer = new Map(writerFields.map((entry) => [entry.name, entry.type]));
  let read = 0, defaults = 0, ignored = 0, promotions = 0;
  const errors = [];
  for (const readerField of readerFields) {
    if (writer.has(readerField.name)) {
      const writerType = writer.get(readerField.name);
      if (writerType === readerField.type) read += 1;
      else if ((PROMOTE[writerType] || []).indexOf(readerField.type) > -1) { read += 1; promotions += 1; }
      else errors.push(readerField.name);
    } else if (Object.prototype.hasOwnProperty.call(readerField, 'default')) defaults += 1;
    else errors.push(readerField.name);
  }
  for (const writerField of writerFields) {
    if (!readerFields.some((entry) => entry.name === writerField.name)) ignored += 1;
  }
  return { verdict: errors.length ? 'incompatible' : 'compatible', read, defaults, ignored, promotions, errors: errors.length };
}

let seed = 20261213;
function random() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const TYPES = ['null', 'boolean', 'int', 'long', 'float', 'double', 'string', 'bytes'];
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
let compared = 0;
for (let trial = 0; trial < 400; trial += 1) {
  const count = 1 + Math.floor(random() * 8);
  const writerFields = [];
  const readerFields = [];
  const used = new Set();
  for (let index = 0; index < count; index += 1) {
    const name = NAMES[Math.floor(random() * NAMES.length)];
    if (used.has(name)) continue;
    used.add(name);
    const writerType = TYPES[Math.floor(random() * TYPES.length)];
    writerFields.push(field(name, writerType));
    const roll = random();
    if (roll < 0.45) readerFields.push(field(name, TYPES[Math.floor(random() * TYPES.length)]));
    else if (roll < 0.7) readerFields.push(field(name, writerType));
    else if (roll < 0.85) readerFields.push(field(name, writerType, { default: null }));
    // otherwise the reader drops the field
  }
  // A reader-only field sometimes appears with a default.
  if (random() < 0.4) readerFields.push(field('z', 'string', random() < 0.6 ? { default: 'none' } : undefined));
  // null is only readable as null; keep the oracle and the page honest by using
  // the same rule the page applies (null promotes to nothing).
  const model = flatModel(writerFields, readerFields);
  const result = run(record('Flat', writerFields), record('Flat', readerFields));
  for (const key of ['verdict', 'errors', 'read', 'defaults', 'ignored', 'promotions']) {
    assert.equal(result[key], model[key], key + ' in trial ' + trial + ' ' + JSON.stringify({ writerFields, readerFields }));
  }
  compared += 1;
}
assert.ok(compared >= 350, 'the sweep compared enough flat records');

// ---- Promotion chain: every step in the table is compatible, every reverse
// step is not.
const ORDER = ['int', 'long', 'float', 'double'];
for (let from = 0; from < ORDER.length; from += 1) {
  for (let to = 0; to < ORDER.length; to += 1) {
    const result = run(record('P', [field('v', ORDER[from])]), record('P', [field('v', ORDER[to])]));
    if (from === to) assert.equal(result.promotions, 0, 'no promotion for ' + ORDER[from]);
    else if (to > from) assert.equal(result.verdict, 'compatible', ORDER[from] + ' to ' + ORDER[to]);
    else assert.equal(result.verdict, 'incompatible', ORDER[from] + ' to ' + ORDER[to]);
  }
}
['string', 'bytes'].forEach((from) => {
  const to = from === 'string' ? 'bytes' : 'string';
  assert.equal(run(record('P', [field('v', from)]), record('P', [field('v', to)])).verdict, 'compatible', from + ' to ' + to);
});

// ---- Invariants a reader must never break.
for (const schema of [
  record('I', [field('a', 'string'), field('b', 'int')]),
  enumSchema('E', ['A', 'B']),
  fixedSchema('F', 12),
  JSON.stringify(['null', 'string']),
  record('Nested', [field('inner', { type: 'record', name: 'Leaf', fields: [field('x', 'double')] })])
]) {
  const same = run(schema, schema);
  assert.equal(same.verdict, 'compatible', 'a schema reads itself: ' + schema);
  assert.equal(same.errors, 0, 'no errors reading itself');
  assert.equal(same.defaults + same.ignored + same.promotions, 0, 'nothing changes reading itself');
}
const added = run(record('I', [field('a', 'string')]), record('I', [field('a', 'string'), field('b', 'long', { default: 7 })]));
assert.equal(added.defaults, 1, 'a defaulted reader field counts once');
const removed = run(record('I', [field('a', 'string'), field('b', 'long')]), record('I', [field('a', 'string')]));
assert.equal(removed.ignored, 1, 'a dropped reader field is skipped once');
assert.equal(removed.verdict, 'compatible', 'dropping a field stays compatible');

// ---- Refusals, pinned by exact message.
const refusals = [
  ['', '"int"', 'Enter the writer schema.'],
  ['"int"', '  ', 'Enter the reader schema.'],
  ['12', '"int"', 'The writer schema must be a JSON string, object or array, not a number.'],
  ['{"type":', '"int"', 'The writer schema is not valid JSON: the text ends before the schema does'],
  ['"Missing"', '"int"', 'The writer schema uses the type Missing, which it does not define above that point.'],
  [record('D', [field('a', { type: 'record', name: 'D', fields: [field('b', 'int')] })]), record('D', [field('a', 'int')]), 'The writer schema defines the name D twice.'],
  ['[{"type":"array","items":"int"},{"type":"array","items":"long"}]', '"int"', 'The writer schema has a union with two array branches.'],
  ['[["null","int"],"string"]', '"int"', 'The writer schema has a union inside another union.'],
  ['{"type":"record","name":"X"}', '"int"', 'The writer schema declares the record X without a fields array.'],
  ['{"type":"enum","name":"E"}', '"int"', 'The writer schema declares the enum E without a symbols array.'],
  ['{"type":"fixed","name":"F"}', '"int"', 'The writer schema declares the fixed F without a positive integer size.'],
  ['{"type":"record","name":"X","fields":[{"name":"a"}]}', '"int"', 'The writer field a has no type.'],
  ['{"type":"record","name":"1bad","fields":[]}', '"int"', 'The writer schema declares the name 1bad, which is not a valid Avro name.'],
  ['{"type":"array"}', '"int"', 'The writer schema declares an array without items.'],
  ['{"type":"map"}', '"int"', 'The writer schema declares a map without values.'],
  ['{}', '"int"', 'The writer schema has an object without a type.'],
  ['[]', '"int"', 'The writer schema has an empty union.'],
  ['{"type":"enum","name":"E","symbols":["A","A"]}', '"int"', 'The writer schema lists the enum symbol A twice.']
];
for (const [writer, reader, message] of refusals) {
  assert.equal(failure(writer, reader), message, JSON.stringify(writer) + ' / ' + JSON.stringify(reader));
}

// ---- Catalog replay: every case in the shipped record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const entry = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(entry, 'catalog record missing');
assert.equal(entry.category, 'Developer', 'category');
assert.equal(entry.subcategory, 'Data', 'subcategory');
assert.equal(entry.risk, 'low', 'risk');
assert.equal(entry.maturity, 'draft', 'maturity');
assert.equal(entry.listed, true, 'listed');
assert.ok(entry.method.length > 900, 'the method explains the resolution rules');
assert.equal(entry.sources.length, 1, 'one source');
assert.equal(entry.sources[0].url, 'https://avro.apache.org/docs/1.11.3/specification/', 'the specification is the source');
assert.equal(entry.testCases.length, 20, 'all catalog cases shipped');
const kinds = (kind) => entry.testCases.filter((testCase) => testCase.kind === kind).length;
assert.equal(kinds('golden'), 5, 'golden cases');
assert.equal(kinds('boundary'), 5, 'boundary cases');
assert.equal(kinds('validation'), 10, 'validation cases');
for (const testCase of entry.testCases) {
  const expected = testCase.expected;
  if (expected.expectedError) {
    assert.equal(failure(testCase.input.writer, testCase.input.reader), expected.expectedError, testCase.name);
    continue;
  }
  const result = run(testCase.input.writer, testCase.input.reader);
  for (const [key, value] of Object.entries(expected)) {
    if (key === 'rowPaths') {
      assert.equal(result.rows.map((row) => row.path + ':' + row.outcome).join('|'), value.join('|'), testCase.name + ' rows');
      continue;
    }
    assert.equal(result[key], value, testCase.name + ' ' + key);
  }
}

// ---- Uniqueness: no other record claims this slug, name, alias or capability.
const keyOwners = new Map();
for (const tool of catalog.tools) {
  for (const key of [tool.slug, tool.name].concat(tool.aliases || [])) {
    const folded = String(key).toLowerCase();
    if (!keyOwners.has(folded)) keyOwners.set(folded, new Set());
    keyOwners.get(folded).add(tool.slug);
  }
}
for (const key of [entry.slug, entry.name].concat(entry.aliases)) {
  assert.deepEqual(Array.from(keyOwners.get(String(key).toLowerCase())), [slug], 'catalog key is unique: ' + key);
}
assert.equal(new Set(entry.aliases).size, entry.aliases.length, 'aliases are internally unique');
assert.equal(new Set(entry.tags).size, entry.tags.length, 'tags are internally unique');
for (const tag of ['developer', 'data', 'avro', 'schema', 'compatibility']) {
  assert.ok(entry.tags.includes(tag), 'new tag present: ' + tag);
}
for (const tool of catalog.tools) {
  if (tool.slug === slug) continue;
  const haystack = [tool.slug, tool.name, tool.description, (tool.aliases || []).join(' ')]
    .join(' ').toLowerCase();
  assert.ok(!/schema resolution|schema compatibility|avro/.test(haystack),
    'no duplicate capability: ' + tool.slug);
}

// ---- The page stays self-contained, offline and keyboard accessible.
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB/.test(html), 'page must not use the network or storage');
assert.ok(!/<script[^>]+src="https?:/i.test(html), 'page must not load remote scripts');
assert.ok(!/<link[^>]+href="https?:/i.test(html), 'page must not load remote styles');
assert.ok(!/https?:\/\//.test(html), 'page must not link off-site');
assert.ok(html.includes('<form id="ac-form"'), 'form missing');
assert.ok(html.includes('<div id="site-header"></div>'), 'shared header hook missing');
assert.ok(html.includes('aria-live="polite"'), 'result region must be announced');
assert.ok(html.includes('role="alert"'), 'error region must be announced');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'page must not use inline event handlers');
assert.ok(!/type="hidden"/i.test(html), 'no hidden inputs');
assert.ok(!/autocomplete="on"/.test(html), 'inputs are not autocompleted');
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.equal((html.match(/<button /g) || []).length, 2, 'one action and one copy button');
for (const id of ['in-writer', 'in-reader']) {
  assert.ok(html.includes('id="' + id + '"'), 'control ' + id + ' missing');
  assert.ok(new RegExp('<label[^>]+for="' + id + '"').test(html), 'label for ' + id + ' missing');
}
assert.equal((html.match(/<textarea /g) || []).length, 2, 'two schema boxes');
assert.ok(/min-height:44px/.test(html), 'controls are at least 44 px tall');
const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
assert.ok(html.includes('ctrlKey || event.metaKey'), 'Ctrl+Enter submits');

console.log('avro schema compatibility: ' + entry.testCases.length + ' catalog cases, '
  + cases.length + ' hand-derived rule cases, ' + compared + ' flat records against an independent model, '
  + refusals.length + ' refusals and the offline contract pass');
