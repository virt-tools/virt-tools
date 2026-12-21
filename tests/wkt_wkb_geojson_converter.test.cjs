/* WKT & WKB -> GeoJSON converter: the published WKT examples, both WKB byte
   orders and type encodings, the ISO and EWKB dimension flags, an independent
   writer swept over generated geometries, exact refusals, the catalog replay
   and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'wkt-wkb-geojson-converter';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* wwk-core:start */';
const endMarker = '/* wwk-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\.|navigator\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = WktWkbCore;', sandbox);
const C = sandbox.module.exports;

const wkt = (text) => C.solve({ format: 'wkt', text });
const wkb = (text) => C.solve({ format: 'wkb', text });
const failure = (format, text) => {
  try { C.solve({ format, text }); } catch (error) { return error.message; }
  return null;
};
const M_DROP = 'The measure (M) ordinate has no GeoJSON equivalent, so it was left out.';
const EMPTY_NOTE = 'An empty geometry has no coordinates; since GeoJSON has no EMPTY form, an empty coordinate array is written.';
const RING_NOTE = 'A polygon ring was not closed, so its first position was repeated at the end.';
const TRAILING_NOTE = 'Bytes after the end of the geometry were ignored.';
const NAN_NOTE = 'A point whose coordinates are all NaN is an empty point in PostGIS, so it is written with an empty coordinate array.';

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['MAX_TEXT', 'boundsOf', 'countPositions', 'formatNumber', 'parseWkbHex', 'parseWkt', 'solve']);
assert.equal(C.MAX_TEXT, 2000000);
assert.equal(C.formatNumber(47.6592), '47.6592');
assert.equal(C.formatNumber(-0), '0');

// ---- The published WKT examples.
{
  const r = wkt('POINT (30 10)');
  assert.equal(r.format, 'WKT');
  assert.equal(r.encoding, 'WKT');
  assert.equal(r.byteOrder, 'n/a');
  assert.equal(r.geometryType, 'Point');
  assert.equal(r.positionCount, 1);
  assert.equal(r.hasZ, false);
  assert.equal(r.hasM, false);
  assert.equal(r.srid, null);
  assert.deepEqual(Array.from(r.bounds), [30, 10, 30, 10]);
  assert.deepEqual(Array.from(r.warnings), []);
  assert.deepEqual(JSON.parse(r.output), { type: 'Point', coordinates: [30, 10] });
}
{
  const r = wkt('LINESTRING (30 10, 10 30, 40 40)');
  assert.deepEqual(JSON.parse(r.output), { type: 'LineString', coordinates: [[30, 10], [10, 30], [40, 40]] });
  assert.equal(r.positionCount, 3);
  assert.deepEqual(Array.from(r.bounds), [10, 10, 40, 40]);
}
{
  const r = wkt('POLYGON ((30 10, 40 40, 20 40, 10 20, 30 10))');
  assert.deepEqual(JSON.parse(r.output), {
    type: 'Polygon',
    coordinates: [[[30, 10], [40, 40], [20, 40], [10, 20], [30, 10]]]
  });
  assert.equal(r.positionCount, 5);
  assert.deepEqual(Array.from(r.warnings), []);
}
{
  const r = wkt('POLYGON ((35 10, 45 45, 15 40, 10 20, 35 10), (20 30, 35 35, 30 20, 20 30))');
  assert.deepEqual(JSON.parse(r.output), {
    type: 'Polygon',
    coordinates: [
      [[35, 10], [45, 45], [15, 40], [10, 20], [35, 10]],
      [[20, 30], [35, 35], [30, 20], [20, 30]]
    ]
  });
  assert.equal(r.positionCount, 9);
  assert.deepEqual(Array.from(r.bounds), [10, 10, 45, 45]);
}
{
  const bare = wkt('MULTIPOINT (10 40, 40 30, 20 20, 30 10)');
  const nested = wkt('MULTIPOINT ((10 40), (40 30), (20 20), (30 10))');
  const expected = { type: 'MultiPoint', coordinates: [[10, 40], [40, 30], [20, 20], [30, 10]] };
  assert.deepEqual(JSON.parse(bare.output), expected);
  assert.deepEqual(JSON.parse(nested.output), expected);
  assert.equal(bare.positionCount, 4);
}
{
  const r = wkt('MULTILINESTRING ((10 10, 20 20, 10 40), (40 40, 30 30, 40 20, 30 10))');
  assert.deepEqual(JSON.parse(r.output), {
    type: 'MultiLineString',
    coordinates: [[[10, 10], [20, 20], [10, 40]], [[40, 40], [30, 30], [40, 20], [30, 10]]]
  });
  assert.equal(r.positionCount, 7);
}
{
  const r = wkt('MULTIPOLYGON (((30 20, 45 40, 10 40, 30 20)), ((15 5, 40 10, 10 20, 5 10, 15 5)))');
  assert.deepEqual(JSON.parse(r.output), {
    type: 'MultiPolygon',
    coordinates: [
      [[[30, 20], [45, 40], [10, 40], [30, 20]]],
      [[[15, 5], [40, 10], [10, 20], [5, 10], [15, 5]]]
    ]
  });
  assert.equal(r.positionCount, 9);
  assert.deepEqual(Array.from(r.bounds), [5, 5, 45, 40]);
}
{
  const r = wkt('MULTIPOLYGON (((40 40, 20 45, 45 30, 40 40)), ((20 35, 10 30, 10 10, 30 5, 45 20, 20 35), (30 20, 20 15, 20 25, 30 20)))');
  assert.equal(r.positionCount, 14);
  assert.deepEqual(Array.from(r.bounds), [10, 5, 45, 45]);
}
{
  const r = wkt('GEOMETRYCOLLECTION (POINT (40 10), LINESTRING (10 10, 20 20, 10 40), POLYGON ((40 40, 20 45, 45 30, 40 40)))');
  assert.deepEqual(JSON.parse(r.output), {
    type: 'GeometryCollection',
    geometries: [
      { type: 'Point', coordinates: [40, 10] },
      { type: 'LineString', coordinates: [[10, 10], [20, 20], [10, 40]] },
      { type: 'Polygon', coordinates: [[[40, 40], [20, 45], [45, 30], [40, 40]]] }
    ]
  });
  assert.equal(r.positionCount, 8);
  assert.deepEqual(Array.from(r.bounds), [10, 10, 45, 45]);
}
{
  const r = wkt('GEOMETRYCOLLECTION(POINT(4 6),LINESTRING(4 6,7 10))');
  assert.equal(r.positionCount, 3);
  assert.deepEqual(Array.from(r.warnings), []);
}

// ---- Dimensions, measures, empties and SRID.
{
  const z = wkt('POINT Z (1 2 3)');
  assert.equal(z.hasZ, true);
  assert.equal(z.hasM, false);
  assert.deepEqual(JSON.parse(z.output), { type: 'Point', coordinates: [1, 2, 3] });
  assert.deepEqual(Array.from(z.warnings), []);
  const attached = wkt('POINTZ (1 2 3)');
  assert.deepEqual(JSON.parse(attached.output), { type: 'Point', coordinates: [1, 2, 3] });
  const implicit = wkt('POINT (1 2 3)');
  assert.equal(implicit.hasZ, true);
  assert.deepEqual(JSON.parse(implicit.output), { type: 'Point', coordinates: [1, 2, 3] });
}
{
  const m = wkt('POINT M (1 1 80)');
  assert.equal(m.hasZ, false);
  assert.equal(m.hasM, true);
  assert.deepEqual(JSON.parse(m.output), { type: 'Point', coordinates: [1, 1] });
  assert.deepEqual(Array.from(m.warnings), [M_DROP]);
  assert.equal(m.output.indexOf('80'), -1);
  const attached = wkt('LINESTRINGM (1 2 3, 4 5 6)');
  assert.equal(attached.hasM, true);
  assert.deepEqual(JSON.parse(attached.output), { type: 'LineString', coordinates: [[1, 2], [4, 5]] });
  assert.deepEqual(Array.from(attached.warnings), [M_DROP]);
  const collection = wkt('GEOMETRYCOLLECTIONM (POINTM (2 3 9), LINESTRINGM (2 3 4, 3 4 5))');
  assert.equal(collection.hasM, true);
  assert.deepEqual(Array.from(collection.warnings), [M_DROP]);
  assert.deepEqual(JSON.parse(collection.output), {
    type: 'GeometryCollection',
    geometries: [
      { type: 'Point', coordinates: [2, 3] },
      { type: 'LineString', coordinates: [[2, 3], [3, 4]] }
    ]
  });
}
{
  const zm = wkt('POINT ZM (1 1 5 60)');
  assert.equal(zm.hasZ, true);
  assert.equal(zm.hasM, true);
  assert.deepEqual(JSON.parse(zm.output), { type: 'Point', coordinates: [1, 1, 5] });
  assert.deepEqual(Array.from(zm.warnings), [M_DROP]);
  assert.equal(zm.output.indexOf('60'), -1);
}
{
  const empty = wkt('POINT EMPTY');
  assert.equal(empty.positionCount, 0);
  assert.equal(empty.bounds, null);
  assert.deepEqual(Array.from(empty.warnings), [EMPTY_NOTE]);
  assert.deepEqual(JSON.parse(empty.output), { type: 'Point', coordinates: [] });
  for (const text of ['LINESTRING EMPTY', 'POLYGON EMPTY', 'MULTIPOINT EMPTY', 'MULTILINESTRING EMPTY', 'MULTIPOLYGON EMPTY']){
    const r = wkt(text);
    assert.equal(r.positionCount, 0, text);
    assert.equal(r.bounds, null, text);
    assert.deepEqual(Array.from(r.warnings), [EMPTY_NOTE], text);
  }
  const gc = wkt('GEOMETRYCOLLECTION EMPTY');
  assert.deepEqual(JSON.parse(gc.output), { type: 'GeometryCollection', geometries: [] });
  assert.equal(gc.positionCount, 0);
  assert.deepEqual(Array.from(gc.warnings), [EMPTY_NOTE]);
}
{
  const srid4326 = wkt('SRID=4326;POINT(-44.3 60.1)');
  assert.equal(srid4326.srid, 4326);
  assert.deepEqual(Array.from(srid4326.warnings), []);
  assert.deepEqual(JSON.parse(srid4326.output), { type: 'Point', coordinates: [-44.3, 60.1] });
  const srid32632 = wkt('SRID=32632;POINT(500000 5400000)');
  assert.equal(srid32632.srid, 32632);
  assert.deepEqual(Array.from(srid32632.warnings), ['SRID 32632 is not written to GeoJSON, and the coordinates are not reprojected.']);
  const zero = wkt('SRID=0;POINT(0 0)');
  assert.equal(zero.srid, 0);
  assert.deepEqual(Array.from(zero.warnings), []);
}
{
  const inherited = wkt('GEOMETRYCOLLECTION Z (POINT (1 2 3), LINESTRING (4 5 6, 7 8 9))');
  assert.equal(inherited.hasZ, true);
  assert.equal(inherited.hasM, false);
  assert.equal(inherited.positionCount, 3);
  assert.deepEqual(Array.from(inherited.warnings), []);
  assert.deepEqual(JSON.parse(inherited.output).geometries[0], { type: 'Point', coordinates: [1, 2, 3] });
  const nested = wkt('GEOMETRYCOLLECTION (POINT Z (1 2 3), GEOMETRYCOLLECTION (POINT (4 5)))');
  assert.equal(nested.hasZ, true);
  assert.equal(nested.positionCount, 2);
  assert.equal(JSON.parse(nested.output).geometries[1].geometries[0].type, 'Point');
}
{
  const openRing = wkt('POLYGON ((0 0, 4 0, 4 4, 0 4))');
  assert.deepEqual(Array.from(openRing.warnings), [RING_NOTE]);
  assert.equal(openRing.positionCount, 5);
  assert.deepEqual(JSON.parse(openRing.output).coordinates[0][4], [0, 0]);
  const triangle = wkt('POLYGON ((0 0, 1 0, 0 1))');
  assert.equal(triangle.positionCount, 4);
  assert.deepEqual(Array.from(triangle.warnings), [RING_NOTE]);
  const closed = wkt('POLYGON ((0 0, 1 0, 0 1, 0 0))');
  assert.deepEqual(Array.from(closed.warnings), []);
  const trailingSemicolon = wkt('POINT (1 2);');
  assert.deepEqual(JSON.parse(trailingSemicolon.output), { type: 'Point', coordinates: [1, 2] });
}
{
  const r = wkt('POINT (1.5e-5 -2.5E+2)');
  assert.deepEqual(Array.from(r.bounds), [0.000015, -250, 0.000015, -250]);
  assert.ok(r.output.indexOf('0.000015') > -1);
  const negativeZero = wkt('POINT (-0 0)');
  assert.equal(negativeZero.output.indexOf('-0'), -1);
}

// ---- WKB: the published examples and both byte orders.
{
  const be = wkb('000000000140000000000000004010000000000000');
  assert.equal(be.format, 'WKB');
  assert.equal(be.encoding, 'ISO WKB');
  assert.equal(be.byteOrder, 'big');
  assert.equal(be.geometryType, 'Point');
  assert.equal(be.positionCount, 1);
  assert.deepEqual(Array.from(be.bounds), [2, 4, 2, 4]);
  assert.deepEqual(Array.from(be.warnings), []);
  assert.deepEqual(JSON.parse(be.output), { type: 'Point', coordinates: [2, 4] });
  const le = wkb('0101000000000000000000F03F000000000000F03F');
  assert.equal(le.byteOrder, 'little');
  assert.deepEqual(JSON.parse(le.output), { type: 'Point', coordinates: [1, 1] });
  const spaced = wkb('01 01000000 000000000000f03f 000000000000f03f');
  assert.deepEqual(JSON.parse(spaced.output), { type: 'Point', coordinates: [1, 1] });
  const prefixed = wkb('0x0101000000000000000000F03F000000000000F03F');
  assert.deepEqual(JSON.parse(prefixed.output), { type: 'Point', coordinates: [1, 1] });
}
{
  const line = wkb('0102000000020000000000000000000040000000000000004000000000000022400000000000002240');
  assert.equal(line.geometryType, 'LineString');
  assert.equal(line.positionCount, 2);
  assert.deepEqual(Array.from(line.bounds), [2, 2, 9, 9]);
  assert.deepEqual(JSON.parse(line.output), { type: 'LineString', coordinates: [[2, 2], [9, 9]] });
}
{
  const isoZ = wkb('01e9030000000000000000f03f00000000000000400000000000000840');
  assert.equal(isoZ.encoding, 'ISO WKB');
  assert.equal(isoZ.hasZ, true);
  assert.equal(isoZ.hasM, false);
  assert.deepEqual(JSON.parse(isoZ.output), { type: 'Point', coordinates: [1, 2, 3] });
  assert.deepEqual(Array.from(isoZ.warnings), []);
  const isoM = wkb('01d1070000000000000000f03f00000000000000400000000000005440');
  assert.equal(isoM.hasZ, false);
  assert.equal(isoM.hasM, true);
  assert.deepEqual(JSON.parse(isoM.output), { type: 'Point', coordinates: [1, 2] });
  assert.deepEqual(Array.from(isoM.warnings), [M_DROP]);
  const isoZM = wkb('01b90b0000000000000000f03f000000000000004000000000000008400000000000001040');
  assert.equal(isoZM.hasZ, true);
  assert.equal(isoZM.hasM, true);
  assert.deepEqual(JSON.parse(isoZM.output), { type: 'Point', coordinates: [1, 2, 3] });
  assert.deepEqual(Array.from(isoZM.warnings), [M_DROP]);
}
{
  const ewkbZ = wkb('01010000a0e6100000000000000000f03f00000000000000400000000000000840');
  assert.equal(ewkbZ.encoding, 'EWKB');
  assert.equal(ewkbZ.srid, 4326);
  assert.equal(ewkbZ.hasZ, true);
  assert.deepEqual(JSON.parse(ewkbZ.output), { type: 'Point', coordinates: [1, 2, 3] });
  assert.deepEqual(Array.from(ewkbZ.warnings), []);
  const ewkbM = wkb('0101000040000000000000f03f00000000000000400000000000005440');
  assert.equal(ewkbM.encoding, 'EWKB');
  assert.equal(ewkbM.hasM, true);
  assert.deepEqual(Array.from(ewkbM.warnings), [M_DROP]);
  const ewkbZM = wkb('01010000c0000000000000f03f000000000000004000000000000008400000000000001040');
  assert.equal(ewkbZM.encoding, 'EWKB');
  assert.equal(ewkbZM.hasZ, true);
  assert.equal(ewkbZM.hasM, true);
  assert.deepEqual(Array.from(ewkbZM.warnings), [M_DROP]);
  const sridBig = wkb('0020000001000010e63ff00000000000004000000000000000');
  assert.equal(sridBig.encoding, 'EWKB');
  assert.equal(sridBig.byteOrder, 'big');
  assert.equal(sridBig.srid, 4326);
  assert.deepEqual(JSON.parse(sridBig.output), { type: 'Point', coordinates: [1, 2] });
  const srid32632 = wkb('0101000020787f0000000000000000f03f0000000000000040');
  assert.equal(srid32632.srid, 32632);
  assert.deepEqual(Array.from(srid32632.warnings), ['SRID 32632 is not written to GeoJSON, and the coordinates are not reprojected.']);
}
{
  const multiPolygon = wkb('010600000002000000010300000002000000050000000000000000000000000000000000000000000000000024400000000000000000000000000000244000000000000024400000000000000000000000000000244000000000000000000000000000000000050000000000000000000040000000000000004000000000000000400000000000001040000000000000104000000000000010400000000000001040000000000000004000000000000000400000000000000040010300000001000000050000000000000000003440000000000000344000000000000039400000000000003440000000000000394000000000000039400000000000003440000000000000394000000000000034400000000000003440');
  assert.equal(multiPolygon.geometryType, 'MultiPolygon');
  assert.equal(multiPolygon.positionCount, 15);
  assert.deepEqual(Array.from(multiPolygon.bounds), [0, 0, 25, 25]);
  const output = JSON.parse(multiPolygon.output);
  assert.equal(output.coordinates.length, 2);
  assert.equal(output.coordinates[0].length, 2);
  assert.equal(output.coordinates[0][1].length, 5);
}
{
  const collection = wkb('0107000000020000000101000000000000000000f03f00000000000000400102000000020000000000000000000840000000000000104000000000000014400000000000001840');
  assert.equal(collection.geometryType, 'GeometryCollection');
  assert.equal(collection.positionCount, 3);
  assert.deepEqual(Array.from(collection.bounds), [1, 2, 5, 6]);
  assert.deepEqual(JSON.parse(collection.output), {
    type: 'GeometryCollection',
    geometries: [
      { type: 'Point', coordinates: [1, 2] },
      { type: 'LineString', coordinates: [[3, 4], [5, 6]] }
    ]
  });
}
{
  const zPoly = wkb('01eb030000010000000500000000000000000000000000000000000000000000000000f03f00000000000010400000000000000000000000000000004000000000000010400000000000001040000000000000084000000000000000000000000000001040000000000000104000000000000000000000000000000000000000000000f03f');
  assert.equal(zPoly.hasZ, true);
  assert.equal(zPoly.positionCount, 5);
  assert.deepEqual(JSON.parse(zPoly.output).coordinates[0][0], [0, 0, 1]);
  const mlZ = wkb('01ed0300000200000001ea0300000200000000000000000000000000000000000000000000000000f03f000000000000f03f000000000000f03f000000000000004001ea03000003000000000000000000004000000000000000400000000000000840000000000000084000000000000008400000000000001040000000000000104000000000000010400000000000001440');
  assert.equal(mlZ.geometryType, 'MultiLineString');
  assert.equal(mlZ.hasZ, true);
  assert.equal(mlZ.positionCount, 5);
  assert.deepEqual(Array.from(mlZ.bounds), [0, 0, 4, 4]);
}
{
  const emptyLine = wkb('010200000000000000');
  assert.deepEqual(JSON.parse(emptyLine.output), { type: 'LineString', coordinates: [] });
  assert.deepEqual(Array.from(emptyLine.warnings), [EMPTY_NOTE]);
  const emptyPolygon = wkb('010300000000000000');
  assert.equal(emptyPolygon.positionCount, 0);
  assert.equal(emptyPolygon.bounds, null);
  assert.deepEqual(Array.from(emptyPolygon.warnings), [EMPTY_NOTE]);
  const nanPoint = wkb('0101000000000000000000f87f000000000000f87f');
  assert.equal(nanPoint.positionCount, 0);
  assert.equal(nanPoint.bounds, null);
  assert.deepEqual(Array.from(nanPoint.warnings), [NAN_NOTE]);
  assert.deepEqual(JSON.parse(nanPoint.output), { type: 'Point', coordinates: [] });
  const trailing = wkb('0101000000000000000000f03f000000000000f03fFFFF');
  assert.deepEqual(Array.from(trailing.warnings), [TRAILING_NOTE]);
  assert.deepEqual(JSON.parse(trailing.output), { type: 'Point', coordinates: [1, 1] });
  const openRing = wkb('0103000000010000000300000000000000000000000000000000000000000000000000f03f00000000000000000000000000000000000000000000f03f');
  assert.deepEqual(Array.from(openRing.warnings), [RING_NOTE]);
  assert.equal(openRing.positionCount, 4);
}

// ---- Refusals.
assert.equal(failure('wkt', ''), 'Paste a WKT or WKB value first.');
assert.equal(failure('wkt', '   \n\t'), 'Paste a WKT or WKB value first.');
assert.equal(failure('wkb', ''), 'Paste a WKT or WKB value first.');
assert.equal(failure('wkt', 'POINT (1 2'), 'Expected ")" to close the position.');
assert.equal(failure('wkt', 'POINT (1 abc)'), 'Expected a number in the position.');
assert.equal(failure('wkt', 'POINT (1 2x)'), 'Ordinates in a position must be separated by whitespace.');
assert.equal(failure('wkt', 'POINT (1 2, 3 4)'), 'Expected ")" to close the position.');
assert.equal(failure('wkt', 'POINT (1)'), 'A position needs at least two ordinates.');
assert.equal(failure('wkt', 'POINT Z (1 2)'), 'A Z position must hold three ordinates.');
assert.equal(failure('wkt', 'POINT M (1 2)'), 'An M position must hold three ordinates.');
assert.equal(failure('wkt', 'POINT ZM (1 2 3)'), 'A ZM position must hold four ordinates.');
assert.equal(failure('wkt', 'POINT (1 2 3 4)'), 'Without a Z or M modifier a position holds two or three ordinates.');
assert.equal(failure('wkt', 'POINT Z Z (1 2 3)'), 'The geometry type has two dimension modifiers.');
assert.equal(failure('wkt', 'POINTZ Z (1 2 3)'), 'The geometry type has two dimension modifiers.');
assert.equal(failure('wkt', 'LINESTRING (0 0, 1 1 1)'), 'A position must keep the same number of ordinates within one geometry.');
assert.equal(failure('wkt', 'LINESTRING ()'), 'A line needs at least two positions.');
assert.equal(failure('wkt', 'POLYGON ()'), 'A polygon needs at least one ring.');
assert.equal(failure('wkt', 'POLYGON ((0 0, 1 1))'), 'A ring needs at least four positions.');
assert.equal(failure('wkt', 'POLYGON ((0 0, 1 0, 0 0))'), 'A ring needs at least four positions.');
assert.equal(failure('wkt', 'MULTIPOINT ()'), 'A multipoint needs at least one position.');
assert.equal(failure('wkt', 'MULTILINESTRING ()'), 'A multilinestring needs at least one line.');
assert.equal(failure('wkt', 'MULTIPOLYGON ()'), 'A multipolygon needs at least one polygon.');
assert.equal(failure('wkt', 'GEOMETRYCOLLECTION ()'), 'A geometry collection needs at least one geometry.');
assert.equal(failure('wkt', 'CIRCLE (0 0, 1 1)'), 'The geometry type "CIRCLE" is not supported; only the seven core WKT geometry types are converted.');
assert.equal(failure('wkt', 'TRIANGLE ((0 0, 0 1, 1 0, 0 0))'), 'The geometry type "TRIANGLE" is not supported; only the seven core WKT geometry types are converted.');
assert.equal(failure('wkt', 'POINT (1 2) POINT (3 4)'), 'Unexpected text after the geometry.');
assert.equal(failure('wkt', 'SRID=-1;POINT(0 0)'), 'SRID must be a non-negative whole number.');
assert.equal(failure('wkt', 'SRID=4326 POINT(0 0)'), 'Expected ";" after SRID.');
assert.equal(failure('wkt', 'SRID=4326;'), 'Expected a geometry type.');
assert.equal(failure('wkt', 'POINT 1 2'), 'Expected "(" after the geometry type.');
assert.equal(failure('wkt', 'POINT (1e309 0)'), 'A position ordinate must be a finite number.');
assert.equal(failure('wkb', '0101000000000000000000F03G'), 'The WKB input contains a character that is not hexadecimal.');
assert.equal(failure('wkb', '0101000000000000000000F03'), 'A WKB hex string needs an even number of digits.');
assert.equal(failure('wkb', '0201000000000000000000F03F000000000000F03F'), 'The byte-order marker must be 0 (big-endian) or 1 (little-endian).');
assert.equal(failure('wkb', '0108000000'), 'The WKB geometry type 8 is not supported.');
assert.equal(failure('wkb', '0100000000'), 'The WKB geometry type 0 is not supported.');
assert.equal(failure('wkb', '01a10f0000'), 'The WKB geometry type 4001 is not supported.');
assert.equal(failure('wkb', '0101000000000000000000F03F'), 'The WKB stream is truncated.');
assert.equal(failure('wkb', '01040000000100000001020000000200000000000000000000000000000000000000000000000000f03f000000000000f03f'), 'A MultiPoint member must be a Point.');
assert.equal(failure('wkb', '01ec030000020000000101000000000000000000f03f0000000000000040010100000000000000000008400000000000001040'), 'A collection member declares a different coordinate dimension.');
assert.equal(failure('wkb', '01020000000100000000000000000000000000000000000000'), 'A line needs at least two positions.');
assert.equal(failure('wkb', '0101000000000000000000f03f000000'), 'The WKB stream is truncated.');
assert.equal(failure('wkb', '0103000000010000000300000000000000000000000000000000000000000000000000f03f000000000000000000000000000000000000000000000000'), 'A ring needs at least four positions.');

// ---- Input size.
{
  const big = ' '.repeat(C.MAX_TEXT + 1);
  assert.equal(failure('wkt', big), 'The input is larger than 2 MB.');
  assert.equal(failure('wkb', big), 'The input is larger than 2 MB.');
}

// ---- An independent writer swept over generated geometries, read back in
// both WKT and WKB (alternating byte order and ISO/EWKB type words).
let seed = 20261221;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const integer = (span) => Math.floor(random() * span * 2 + 0.5) - span;
const DIMS = [
  { name: '', z: false, m: false },
  { name: 'Z', z: true, m: false },
  { name: 'M', z: false, m: true },
  { name: 'ZM', z: true, m: true }
];
const genPosition = (dims) => {
  const out = [];
  const count = 2 + (dims.z ? 1 : 0) + (dims.m ? 1 : 0);
  for (let i = 0; i < count; i += 1) out.push(integer(24) / 2);
  return out;
};
const genRing = (dims) => {
  const ring = [];
  const count = 3 + Math.floor(random() * 2);
  for (let i = 0; i < count; i += 1) ring.push(genPosition(dims));
  ring.push(ring[0].slice());
  return ring;
};
const genGeometry = (dims, depth) => {
  const types = depth > 0
    ? ['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon']
    : ['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection'];
  const type = types[Math.floor(random() * types.length)];
  if (type === 'Point') return { type, coordinates: genPosition(dims) };
  if (type === 'LineString') return { type, coordinates: [genPosition(dims), genPosition(dims), genPosition(dims)] };
  if (type === 'Polygon') return { type, coordinates: [genRing(dims), genRing(dims)] };
  if (type === 'MultiPoint') return { type, coordinates: [genPosition(dims), genPosition(dims)] };
  if (type === 'MultiLineString') return { type, coordinates: [[genPosition(dims), genPosition(dims)], [genPosition(dims), genPosition(dims), genPosition(dims)]] };
  if (type === 'MultiPolygon') return { type, coordinates: [[genRing(dims)], [genRing(dims), genRing(dims)]] };
  return { type, geometries: [genGeometry(dims, depth + 1), genGeometry(dims, depth + 1)] };
};
const expectedPosition = (raw, dims) => {
  const out = [raw[0], raw[1]];
  if (dims.z) out.push(raw[2]);
  return out;
};
const expectedGeometry = (g, dims) => {
  if (g.type === 'Point') return { type: 'Point', coordinates: expectedPosition(g.coordinates, dims) };
  if (g.type === 'LineString') return { type: 'LineString', coordinates: g.coordinates.map((p) => expectedPosition(p, dims)) };
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: g.coordinates.map((ring) => ring.map((p) => expectedPosition(p, dims))) };
  if (g.type === 'MultiPoint') return { type: 'MultiPoint', coordinates: g.coordinates.map((p) => expectedPosition(p, dims)) };
  if (g.type === 'MultiLineString') return { type: 'MultiLineString', coordinates: g.coordinates.map((line) => line.map((p) => expectedPosition(p, dims))) };
  if (g.type === 'MultiPolygon') return { type: 'MultiPolygon', coordinates: g.coordinates.map((poly) => poly.map((ring) => ring.map((p) => expectedPosition(p, dims)))) };
  return { type: 'GeometryCollection', geometries: g.geometries.map((child) => expectedGeometry(child, dims)) };
};
const wktPosition = (raw) => raw.join(' ');
const wktRing = (ring) => '(' + ring.map(wktPosition).join(', ') + ')';
const wktGeometry = (g, dims) => {
  const suffix = dims.name ? ' ' + dims.name : '';
  if (g.type === 'Point') return 'POINT' + suffix + ' (' + wktPosition(g.coordinates) + ')';
  if (g.type === 'LineString') return 'LINESTRING' + suffix + ' (' + g.coordinates.map(wktPosition).join(', ') + ')';
  if (g.type === 'Polygon') return 'POLYGON' + suffix + ' (' + g.coordinates.map(wktRing).join(', ') + ')';
  if (g.type === 'MultiPoint') return 'MULTIPOINT' + suffix + ' (' + g.coordinates.map((p) => '(' + wktPosition(p) + ')').join(', ') + ')';
  if (g.type === 'MultiLineString') return 'MULTILINESTRING' + suffix + ' (' + g.coordinates.map((line) => '(' + line.map(wktPosition).join(', ') + ')').join(', ') + ')';
  if (g.type === 'MultiPolygon') return 'MULTIPOLYGON' + suffix + ' (' + g.coordinates.map((poly) => '(' + poly.map(wktRing).join(', ') + ')').join(', ') + ')';
  return 'GEOMETRYCOLLECTION' + suffix + ' (' + g.geometries.map((child) => wktGeometry(child, dims)).join(', ') + ')';
};
const u32 = (value, little) => {
  const b = Buffer.alloc(4);
  if (little) b.writeUInt32LE(value >>> 0, 0);
  else b.writeUInt32BE(value >>> 0, 0);
  return b;
};
const f64 = (value, little) => {
  const b = Buffer.alloc(8);
  if (little) b.writeDoubleLE(value, 0);
  else b.writeDoubleBE(value, 0);
  return b;
};
const BASE_TYPE = { Point: 1, LineString: 2, Polygon: 3, MultiPoint: 4, MultiLineString: 5, MultiPolygon: 6, GeometryCollection: 7 };
const wkbPosition = (raw, little) => Buffer.concat(raw.map((v) => f64(v, little)));
const wkbGeometry = (g, dims, little, useEwkb) => {
  const base = BASE_TYPE[g.type];
  let word;
  if (useEwkb){
    word = base;
    if (dims.z) word = (word | 0x80000000) >>> 0;
    if (dims.m) word = (word | 0x40000000) >>> 0;
  } else {
    word = base + (dims.z && dims.m ? 3000 : dims.z ? 1000 : dims.m ? 2000 : 0);
  }
  const head = Buffer.concat([Buffer.from([little ? 1 : 0]), u32(word, little)]);
  let body = Buffer.alloc(0);
  if (g.type === 'Point'){
    body = wkbPosition(g.coordinates, little);
  } else if (g.type === 'LineString'){
    body = Buffer.concat([u32(g.coordinates.length, little)].concat(g.coordinates.map((p) => wkbPosition(p, little))));
  } else if (g.type === 'Polygon'){
    body = Buffer.concat([u32(g.coordinates.length, little)].concat(g.coordinates.map((ring) =>
      Buffer.concat([u32(ring.length, little)].concat(ring.map((p) => wkbPosition(p, little)))))));
  } else if (g.type === 'MultiPoint' || g.type === 'MultiLineString' || g.type === 'MultiPolygon'){
    body = Buffer.concat([u32(g.coordinates.length, little)].concat(g.coordinates.map((child) =>
      wkbGeometry({ type: g.type.replace('Multi', ''), coordinates: child }, dims, little, useEwkb))));
  } else {
    body = Buffer.concat([u32(g.geometries.length, little)].concat(g.geometries.map((child) => wkbGeometry(child, dims, little, useEwkb))));
  }
  return Buffer.concat([head, body]);
};
for (let iteration = 0; iteration < 120; iteration += 1){
  const dims = DIMS[iteration % DIMS.length];
  const raw = genGeometry(dims, 0);
  const expected = expectedGeometry(raw, dims);
  const warnings = dims.m ? [M_DROP] : [];
  const text = wktGeometry(raw, dims);
  const fromWkt = wkt(text);
  assert.equal(fromWkt.geometryType, raw.type, 'sweep wkt ' + iteration);
  assert.deepEqual(JSON.parse(fromWkt.output), expected, 'sweep wkt output ' + iteration + ' ' + text);
  assert.deepEqual(Array.from(fromWkt.warnings), warnings, 'sweep wkt warnings ' + iteration);
  assert.equal(fromWkt.hasZ, dims.z, 'sweep wkt hasZ ' + iteration);
  assert.equal(fromWkt.hasM, dims.m, 'sweep wkt hasM ' + iteration);
  const little = iteration % 2 === 0;
  const useEwkb = iteration % 3 === 0;
  const hex = wkbGeometry(raw, dims, little, useEwkb).toString('hex');
  const fromWkb = wkb(hex);
  assert.equal(fromWkb.geometryType, raw.type, 'sweep wkb ' + iteration);
  assert.deepEqual(JSON.parse(fromWkb.output), expected, 'sweep wkb output ' + iteration + ' ' + hex);
  assert.deepEqual(Array.from(fromWkb.warnings), warnings, 'sweep wkb warnings ' + iteration);
  assert.equal(fromWkb.hasZ, dims.z, 'sweep wkb hasZ ' + iteration);
  assert.equal(fromWkb.hasM, dims.m, 'sweep wkb hasM ' + iteration);
  assert.equal(fromWkb.byteOrder, little ? 'little' : 'big', 'sweep wkb order ' + iteration);
  const ewkbEffective = useEwkb && (dims.z || dims.m);
  assert.equal(fromWkb.encoding, ewkbEffective ? 'EWKB' : 'ISO WKB', 'sweep wkb encoding ' + iteration);
  assert.deepEqual(Array.from(fromWkt.bounds), Array.from(fromWkb.bounds), 'sweep bounds ' + iteration);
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
for (const item of record.testCases){
  assert.ok(!names.has(item.name), 'duplicate case name: ' + item.name);
  names.add(item.name);
  const format = item.input.format || 'wkt';
  const message = failure(format, item.input.text);
  if (item.expectedError){
    assert.equal(message, item.expectedError, item.name);
    continue;
  }
  assert.equal(message, null, item.name + ' should convert');
  const result = C.solve(item.input);
  Object.keys(item.expected).forEach((key) => {
    const want = item.expected[key];
    if (key === 'outputContains'){
      want.forEach((fragment) => assert.ok(result.output.indexOf(fragment) > -1, item.name + ' missing ' + fragment));
    } else if (key === 'outputExcludes'){
      want.forEach((fragment) => assert.ok(result.output.indexOf(fragment) === -1, item.name + ' contains ' + fragment));
    } else if (key === 'warnings'){
      assert.deepEqual(Array.from(result.warnings), want, item.name);
    } else if (key === 'bounds'){
      assert.deepEqual(result.bounds === null ? null : Array.from(result.bounds), want, item.name + ' bounds');
    } else {
      assert.equal(result[key], want, item.name + ' / ' + key);
    }
  });
}

// ---- Page contract.
assert.match(html, /<title>WKT &amp; WKB → GeoJSON Converter — Virtual Tools<\/title>/);
assert.equal((html.match(/<h1/g) || []).length, 1, 'one page heading');
assert.ok(html.indexOf('/assets/style.css') > -1 && html.indexOf('/assets/app.js') > -1, 'shared assets');
assert.ok(html.indexOf('<div id="site-header"></div>') > -1, 'shared header mount');
assert.ok(!/<script[^>]+src="https?:/.test(html), 'no off-site script');
assert.ok(!/(?:href|src)="https?:\/\//.test(html), 'no off-site assets or links');
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g), (match) => match[1]);
assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
['source', 'format', 'convert-form', 'convert-err', 'convert-out', 'run', 'example', 'clear', 'method'].forEach((id) => {
  assert.ok(ids.indexOf(id) > -1, 'missing id ' + id);
});
assert.equal(ids.indexOf('result'), -1, 'the result textarea is built at runtime');
assert.ok(/<label class="f" for="source"/.test(html), 'the textarea has a label');
assert.ok(/<label class="f" for="format"/.test(html), 'the format select has a label');
assert.ok(/aria-live="polite"/.test(html), 'the result is announced');
assert.ok(html.indexOf('color:var(--on-accent,#fff)') > -1, 'the primary button uses the on-accent token');
assert.ok(/event\.ctrlKey \|\| event\.metaKey/.test(html), 'Ctrl+Enter submits');
assert.ok(html.indexOf('Ctrl+Enter') > -1, 'the hint names the shortcut');
assert.ok(html.indexOf('.tool-sources li,.tool-sources a{overflow-wrap:anywhere}') > -1, 'source links wrap');

console.log('wkt-wkb-geojson-converter: ' + record.testCases.length + ' catalog cases, the core suite and the sweep passed');
