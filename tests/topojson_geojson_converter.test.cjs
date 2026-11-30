/* TopoJSON -> GeoJSON converter: the specification's own examples, quantized arc
   decoding, negative indexes, arc joining, an independent reference decoder
   swept over generated topologies, exact refusals, the catalog replay and the
   page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'topojson-geojson-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* tjg-core:start */';
const endMarker = '/* tjg-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = TopoJsonCore;', sandbox);
const C = sandbox.module.exports;

const text = (topology) => JSON.stringify(topology);
const convert = (topology) => C.solve({ text: text(topology) });
const failure = (value) => {
  try { C.solve({ text: value }); } catch (error) { return error.message; }
  return null;
};
const NESTED_PROPERTIES = 'A geometry inside a GeometryCollection carries its own properties, which a GeoJSON geometry cannot hold, so they were left out.';

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['MAX_TEXT', 'decodeArcs', 'formatNumber', 'joinArcs', 'solve', 'topologyToGeoJson', 'transformPosition']);
assert.equal(C.MAX_TEXT, 2000000);
assert.equal(C.formatNumber(47.6592), '47.6592');
assert.equal(C.formatNumber(-0), '0');

// ---- The specification's plain example: the expected GeoJSON is written here.
const specPlain = {
  type: 'Topology',
  objects: {
    example: {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', properties: { prop0: 'value0' }, coordinates: [102, 0.5] },
        { type: 'LineString', properties: { prop0: 'value0', prop1: 0 }, arcs: [0] },
        { type: 'Polygon', properties: { prop0: 'value0', prop1: { this: 'that' } }, arcs: [[-2]] }
      ]
    }
  },
  arcs: [
    [[102, 0], [103, 1], [104, 0], [105, 1]],
    [[100, 0], [101, 0], [101, 1], [100, 1], [100, 0]]
  ]
};
{
  const result = convert(specPlain);
  assert.equal(result.featureCount, 1);
  assert.equal(result.geometryCount, 3);
  assert.equal(result.coordinateCount, 10);
  assert.equal(result.arcCount, 2);
  assert.equal(result.quantized, false);
  assert.deepEqual(Array.from(result.warnings), [NESTED_PROPERTIES]);
  assert.deepEqual(JSON.parse(result.output), {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: null,
      geometry: {
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: [102, 0.5] },
          { type: 'LineString', coordinates: [[102, 0], [103, 1], [104, 0], [105, 1]] },
          { type: 'Polygon', coordinates: [[[100, 0], [100, 1], [101, 1], [101, 0], [100, 0]]] }
        ]
      }
    }]
  });
}

// ---- The specification's quantized example: scale, translate and delta encoding.
const specQuantized = {
  type: 'Topology',
  transform: { scale: [0.0005000500050005, 0.00010001000100010001], translate: [100, 0] },
  objects: {
    example: {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', properties: { prop0: 'value0' }, coordinates: [4000, 5000] },
        { type: 'LineString', properties: { prop0: 'value0', prop1: 0 }, arcs: [0] },
        { type: 'Polygon', properties: { prop0: 'value0', prop1: { this: 'that' } }, arcs: [[1]] }
      ]
    }
  },
  arcs: [
    [[4000, 0], [1999, 9999], [2000, -9999], [2000, 9999]],
    [[0, 0], [0, 9999], [2000, 0], [0, -9999], [-2000, 0]]
  ]
};
{
  const result = convert(specQuantized);
  assert.equal(result.quantized, true);
  assert.equal(result.coordinateCount, 10);
  const output = JSON.parse(result.output);
  const members = output.features[0].geometry.geometries;
  const sx = 0.0005000500050005;
  const sy = 0.00010001000100010001;
  // The Point is transformed but never delta-decoded.
  assert.deepEqual(members[0].coordinates, [4000 * sx + 100, 5000 * sy + 0]);
  // The line accumulates the deltas 4000, +1999, +2000, +2000.
  const xs = [4000, 5999, 7999, 9999].map((value) => value * sx + 100);
  const ys = [0, 9999, 0, 9999].map((value) => value * sy + 0);
  assert.deepEqual(members[1].coordinates, xs.map((x, index) => [x, ys[index]]));
  // The polygon's own arc decodes to a closed ring at 100 and 101.0001.
  const ring = members[2].coordinates[0];
  assert.equal(ring.length, 5);
  assert.deepEqual(ring[0], [100, 0]);
  assert.deepEqual(ring[1], [100, 9999 * sy]);
  assert.deepEqual(ring[2], [2000 * sx + 100, 9999 * sy]);
  assert.deepEqual(ring[3], [2000 * sx + 100, 0]);
  assert.deepEqual(ring[4], [100, 0]);
}

// ---- Reverse arc indexes, joining and closing.
{
  const reversed = convert({ type: 'Topology', objects: { r: { type: 'Polygon', arcs: [[-1]] } },
    arcs: [[[0, 0], [1, 0], [2, 0]]] });
  assert.deepEqual(JSON.parse(reversed.output).features[0].geometry.coordinates,
    [[[2, 0], [1, 0], [0, 0], [2, 0]]]);
  assert.match(reversed.warnings[0], /not closed/);
}
{
  const joined = convert({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [0, 1] } },
    arcs: [[[0, 0], [1, 0]], [[1, 0], [2, 0]]] });
  assert.deepEqual(JSON.parse(joined.output).features[0].geometry.coordinates,
    [[0, 0], [1, 0], [2, 0]]);
  assert.deepEqual(Array.from(joined.warnings), []);
}
{
  const gap = convert({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [0, 1] } },
    arcs: [[[0, 0], [1, 0]], [[5, 5], [6, 5]]] });
  assert.equal(gap.coordinateCount, 4);
  assert.equal(gap.warnings.length, 1);
  assert.match(gap.warnings[0], /do not meet/);
}
{
  const joined = convert({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [-2, -1] } },
    arcs: [[[9, 9], [5, 5]], [[5, 5], [1, 1]]] });
  // -2 is the reversed second arc (1,1 -> 5,5) and -1 the reversed first (5,5 -> 9,9),
  // which meet at 5,5, so the shared position is written once.
  assert.deepEqual(JSON.parse(joined.output).features[0].geometry.coordinates,
    [[1, 1], [5, 5], [9, 9]]);
  assert.deepEqual(Array.from(joined.warnings), []);
}

// ---- Multi types, extra dimensions, ids and empty object maps.
{
  const multi = convert({ type: 'Topology', objects: { m: { type: 'MultiPolygon', arcs: [[[0]], [[1], [2]]] } },
    arcs: [
      [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]],
      [[10, 10], [12, 10], [12, 12], [10, 12], [10, 10]],
      [[11, 11], [11.5, 11], [11.5, 11.5], [11, 11.5], [11, 11]]
    ] });
  const coordinates = JSON.parse(multi.output).features[0].geometry.coordinates;
  assert.equal(coordinates.length, 2);
  assert.equal(coordinates[1].length, 2);
  assert.equal(multi.coordinateCount, 15);
}
{
  const multiLine = convert({ type: 'Topology', objects: { m: { type: 'MultiLineString', arcs: [[0], [1]] } },
    arcs: [[[0, 0], [1, 1]], [[2, 2], [3, 3], [4, 4]]] });
  assert.deepEqual(JSON.parse(multiLine.output).features[0].geometry.coordinates,
    [[[0, 0], [1, 1]], [[2, 2], [3, 3], [4, 4]]]);
}
{
  const point = convert({ type: 'Topology', objects: { p: { type: 'Point', coordinates: [1, 2, 300] } }, arcs: [] });
  assert.deepEqual(JSON.parse(point.output).features[0].geometry.coordinates, [1, 2, 300]);
}
{
  const quantizedZ = convert({ type: 'Topology', transform: { scale: [0.5, 0.5], translate: [10, 20] },
    objects: { p: { type: 'Point', coordinates: [2, 4, 300] } }, arcs: [] });
  assert.deepEqual(JSON.parse(quantizedZ.output).features[0].geometry.coordinates, [11, 22, 300]);
}
{
  const identified = convert({ type: 'Topology',
    objects: { o: { type: 'Point', id: 'abc', properties: { k: 1 }, coordinates: [1, 2] } }, arcs: [] });
  const feature = JSON.parse(identified.output).features[0];
  assert.equal(feature.id, 'abc');
  assert.deepEqual(feature.properties, { k: 1 });
}
{
  const empty = convert({ type: 'Topology', objects: {}, arcs: [] });
  assert.equal(empty.featureCount, 0);
  assert.equal(empty.warnings.length, 1);
  assert.match(empty.warnings[0], /no objects/);
}

// ---- An independent reference decoder, swept over generated topologies.
function reference(topology) {
  const transform = topology.transform || null;
  const arcs = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    const out = [];
    for (const position of arc) {
      if (transform) {
        x += position[0];
        y += position[1];
        out.push([x * transform.scale[0] + transform.translate[0], y * transform.scale[1] + transform.translate[1]]);
      } else {
        out.push([position[0], position[1]]);
      }
    }
    return out;
  });
  const walk = (indexes) => {
    const out = [];
    for (const raw of indexes) {
      const points = raw < 0 ? arcs[~raw].map((p) => p.slice()).reverse() : arcs[raw].map((p) => p.slice());
      if (out.length === 0) {
        out.push(...points);
        continue;
      }
      const last = out[out.length - 1];
      const startsTogether = last[0] === points[0][0] && last[1] === points[0][1];
      out.push(...(startsTogether ? points.slice(1) : points));
    }
    return out;
  };
  const closed = (indexes) => {
    const ring = walk(indexes);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
    return ring;
  };
  const geometry = (g) => {
    const point = (p) => (transform ? [p[0] * transform.scale[0] + transform.translate[0], p[1] * transform.scale[1] + transform.translate[1]] : p.slice());
    if (g.type === 'Point') return { type: 'Point', coordinates: point(g.coordinates) };
    if (g.type === 'MultiPoint') return { type: 'MultiPoint', coordinates: g.coordinates.map(point) };
    if (g.type === 'LineString') return { type: 'LineString', coordinates: walk(g.arcs) };
    if (g.type === 'MultiLineString') return { type: 'MultiLineString', coordinates: g.arcs.map(walk) };
    if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.arcs.map(closed) };
    if (g.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: g.arcs.map((rings) => rings.map(closed)) };
    return { type: 'GeometryCollection', geometries: g.geometries.map(geometry) };
  };
  const features = Object.keys(topology.objects).map((name) => {
    const g = topology.objects[name];
    const feature = { type: 'Feature', properties: g.properties === undefined ? null : g.properties, geometry: geometry(g) };
    if (g.id !== undefined) feature.id = g.id;
    return feature;
  });
  return { type: 'FeatureCollection', features };
}

let seed = 20261130;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const integer = (span) => Math.floor(random() * span * 2 + 0.5) - span;
for (let iteration = 0; iteration < 200; iteration += 1) {
  const quantized = iteration % 2 === 0;
  const arcs = [];
  const arcCount = 2 + Math.floor(random() * 3);
  for (let a = 0; a < arcCount; a += 1) {
    const arc = [];
    const length = 3 + Math.floor(random() * 3);
    for (let p = 0; p < length; p += 1) {
      arc.push(quantized ? [integer(40), integer(40)] : [integer(40) / 2, integer(40) / 2]);
    }
    arcs.push(arc);
  }
  const topology = {
    type: 'Topology',
    objects: {
      collection: {
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: quantized ? [integer(40), integer(40)] : [integer(40) / 2, integer(40) / 2] },
          { type: 'LineString', arcs: [0, -1] },
          { type: 'Polygon', arcs: [[arcCount - 1]] },
          { type: 'MultiLineString', arcs: [[-1], [0]] }
        ]
      }
    },
    arcs
  };
  if (quantized) {
    topology.transform = {
      scale: [0.01 + random() / 4, 0.01 + random() / 4],
      translate: [integer(50), integer(50)]
    };
  }
  const result = C.solve({ text: JSON.stringify(topology) });
  assert.deepEqual(JSON.parse(result.output), reference(topology), 'sweep case ' + iteration);
}

// ---- Refusals.
assert.equal(failure(''), 'Paste a TopoJSON document first.');
assert.equal(failure('   '), 'Paste a TopoJSON document first.');
assert.equal(failure('{nope'), 'The input is not valid JSON.');
assert.equal(failure('[]'), 'The root object must have type "Topology".');
assert.equal(failure(text({ type: 'FeatureCollection' })), 'The root object must have type "Topology".');
assert.equal(failure(text({ type: 'Topology', arcs: [] })), 'The topology needs an objects object.');
assert.equal(failure(text({ type: 'Topology', objects: {} })), 'The topology needs an arcs array.');
assert.equal(failure(text({ type: 'Topology', objects: {}, arcs: [[[0, 0]]] })), 'Every arc needs at least two positions.');
assert.equal(failure(text({ type: 'Topology', objects: {}, arcs: [[[0, 'x'], [1, 1]]] })), 'A position must hold at least two finite numbers.');
assert.equal(failure(text({ type: 'Topology', transform: { scale: [1, 2, 3], translate: [0, 0] }, objects: {}, arcs: [] })),
  'The transform needs two-element scale and translate arrays.');
assert.equal(failure(text({ type: 'Topology', transform: { scale: [0.5, 0.5], translate: [0, 0] },
  objects: { p: { type: 'Point', coordinates: [0.5, 2] } }, arcs: [] })), 'A quantized topology needs integer positions.');
assert.equal(failure(text({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [3] } }, arcs: [[[0, 0], [1, 1]]] })),
  'An arc index must point at an arc in this topology.');
assert.equal(failure(text({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [0.5] } }, arcs: [[[0, 0], [1, 1]]] })),
  'An arc index must point at an arc in this topology.');
assert.equal(failure(text({ type: 'Topology', objects: { l: { type: 'LineString', arcs: [] } }, arcs: [[[0, 0], [1, 1]]] })),
  'A line or ring needs at least one arc.');
assert.equal(failure(text({ type: 'Topology', objects: { r: { type: 'Polygon', arcs: [[0]] } }, arcs: [[[0, 0], [1, 0]]] })),
  'A polygon ring needs at least four positions.');
assert.equal(failure(text({ type: 'Topology', objects: { r: { type: 'Polygon' } }, arcs: [] })),
  'A polygon needs an arcs array of ring indexes.');
assert.equal(failure(text({ type: 'Topology', objects: { c: { type: 'Circle' } }, arcs: [] })),
  'The geometry type "Circle" is not a TopoJSON type.');
assert.equal(failure(text({ type: 'Topology', objects: { s: 'thing' }, arcs: [] })),
  'A geometry must be an object with a type.');
assert.equal(failure(text({ type: 'Topology', objects: { p: { type: 'Point', properties: [1], coordinates: [0, 0] } }, arcs: [] })),
  'The properties member must be a JSON object or null.');
assert.equal(failure(text({ type: 'Topology', objects: { m: { type: 'MultiPoint', coordinates: 5 } }, arcs: [] })),
  'MultiPoint coordinates must be an array of positions.');
assert.equal(failure(text({ type: 'Topology', objects: { g: { type: 'GeometryCollection' } }, arcs: [] })),
  'A GeometryCollection needs a geometries array.');

// ---- Input size.
{
  const big = ' '.repeat(C.MAX_TEXT + 1);
  assert.equal(failure(big), 'The input is larger than 2 MB.');
}

// ---- Catalog record and its cases.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(record.category, 'Geography');
assert.equal(record.subcategory, 'Conversion');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.listed, true);
assert.ok(record.description.length >= 60 && record.description.length <= 220, 'description length');
assert.ok(record.method.length > 400, 'method notes');
assert.ok(record.sources.length >= 2, 'two documented sources');
record.sources.forEach((source) => {
  assert.ok(source.title.length > 20, 'source title');
  assert.match(source.url, /^https:\/\//);
});
assert.ok(record.testCases.length >= 18, 'catalog cases');
const kinds = new Set(record.testCases.map((item) => item.kind));
['golden', 'boundary', 'validation'].forEach((kind) => assert.ok(kinds.has(kind), 'missing ' + kind + ' cases'));

const names = new Set();
for (const item of record.testCases) {
  assert.ok(!names.has(item.name), 'duplicate case name: ' + item.name);
  names.add(item.name);
  const message = failure(item.input.text);
  if (item.expectedError) {
    assert.equal(message, item.expectedError, item.name);
    continue;
  }
  assert.equal(message, null, item.name + ' should convert');
  const result = C.solve(item.input);
  Object.keys(item.expected).forEach((key) => {
    const want = item.expected[key];
    if (key === 'outputContains') {
      want.forEach((fragment) => assert.ok(result.output.indexOf(fragment) > -1, item.name + ' missing ' + fragment));
    } else if (key === 'warnings') {
      assert.deepEqual(Array.from(result.warnings), want, item.name);
    } else {
      assert.equal(result[key], want, item.name + ' / ' + key);
    }
  });
}

// ---- Page contract.
assert.match(html, /<title>TopoJSON → GeoJSON Converter — Virtual Tools<\/title>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.ok(html.indexOf('/assets/style.css') > -1 && html.indexOf('/assets/app.js') > -1, 'shared assets');
assert.ok(html.indexOf('<div id="site-header"></div>') > -1, 'shared header mount');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no off-site script');
assert.ok(!/(?:href|src)="https?:\/\//.test(html), 'no off-site assets or links');
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
['source', 'convert-form', 'convert-err', 'convert-out', 'run', 'example', 'clear', 'method'].forEach((id) => {
  assert.ok(ids.indexOf(id) > -1, 'missing id ' + id);
});
assert.equal(ids.indexOf('result'), -1, 'the result textarea is built at runtime');
assert.ok(/<label class="f" for="source"/.test(html), 'the textarea has a label');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');

console.log('topojson-geojson-converter: ' + record.testCases.length + ' catalog cases, the core suite and the sweep passed');
