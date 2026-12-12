/* Image redaction: area normalisation, solid / pixelate / blur application
   against an independent naive oracle, catalog replay and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'image-redaction';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* redaction-core:start */';
const endMarker = '/* redaction-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = RedactionCore;', sandbox);
const C = sandbox.module.exports;

const hex = (r, g, b) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
const norm = (...args) => {
  const rect = C.normalize(...args);
  return rect ? { x: rect.x, y: rect.y, w: rect.w, h: rect.h } : null;
};
const gray = (v) => hex(v, v, v);
function buffer(width, height, hexes) {
  const data = new Uint8ClampedArray(width * height * 4);
  hexes.forEach((value, index) => {
    const n = parseInt(value.slice(1), 16);
    data[index * 4] = (n >> 16) & 255;
    data[index * 4 + 1] = (n >> 8) & 255;
    data[index * 4 + 2] = n & 255;
    data[index * 4 + 3] = 255;
  });
  return data;
}
const pixels = (data, count) => Array.from({ length: count }, (_, i) => hex(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));

// ---- An independent oracle: direct neighbourhood averaging, no running sums,
// no shared code with the page.
function oracleBlur(data, width, height, rect, radius) {
  const x0 = Math.max(0, rect.x - radius), y0 = Math.max(0, rect.y - radius);
  const x1 = Math.min(width, rect.x + rect.w + radius), y1 = Math.min(height, rect.y + rect.h + radius);
  const ew = x1 - x0, eh = y1 - y0;
  let buf = new Uint8ClampedArray(ew * eh * 4);
  for (let y = 0; y < eh; y += 1) {
    for (let x = 0; x < ew; x += 1) {
      for (let c = 0; c < 4; c += 1) buf[(y * ew + x) * 4 + c] = data[((y0 + y) * width + x0 + x) * 4 + c];
    }
  }
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, v));
  for (let pass = 0; pass < 3; pass += 1) {
    for (const horizontal of [true, false]) {
      const next = new Uint8ClampedArray(buf.length);
      for (let y = 0; y < eh; y += 1) {
        for (let x = 0; x < ew; x += 1) {
          for (let c = 0; c < 4; c += 1) {
            let sum = 0, count = 0;
            for (let k = -radius; k <= radius; k += 1) {
              const sy = horizontal ? y : clamp(y + k, eh);
              const sx = horizontal ? clamp(x + k, ew) : x;
              sum += buf[(sy * ew + sx) * 4 + c];
              count += 1;
            }
            next[(y * ew + x) * 4 + c] = Math.round(sum / count);
          }
        }
      }
      buf = next;
    }
  }
  const out = new Uint8ClampedArray(data);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      for (let c = 0; c < 4; c += 1) out[(y * width + x) * 4 + c] = buf[((y - y0) * ew + (x - x0)) * 4 + c];
    }
  }
  return out;
}
function oraclePixelate(data, width, rect, block) {
  const out = new Uint8ClampedArray(data);
  for (let by = rect.y; by < rect.y + rect.h; by += block) {
    for (let bx = rect.x; bx < rect.x + rect.w; bx += block) {
      const xEnd = Math.min(bx + block, rect.x + rect.w);
      const yEnd = Math.min(by + block, rect.y + rect.h);
      const sums = [0, 0, 0, 0];
      let count = 0;
      for (let y = by; y < yEnd; y += 1) {
        for (let x = bx; x < xEnd; x += 1) {
          for (let c = 0; c < 4; c += 1) sums[c] += data[(y * width + x) * 4 + c];
          count += 1;
        }
      }
      for (let y = by; y < yEnd; y += 1) {
        for (let x = bx; x < xEnd; x += 1) {
          for (let c = 0; c < 4; c += 1) out[(y * width + x) * 4 + c] = Math.round(sums[c] / count);
        }
      }
    }
  }
  return out;
}
function oracleSolid(data, width, rect) {
  const out = new Uint8ClampedArray(data);
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const p = (y * width + x) * 4;
      out[p] = 0; out[p + 1] = 0; out[p + 2] = 0; out[p + 3] = 255;
    }
  }
  return out;
}
function oracle(data, width, height, rect, effect, strength) {
  if (effect === 'solid') return oracleSolid(data, width, rect);
  if (effect === 'pixelate') return oraclePixelate(data, width, rect, C.strengthFor(effect, strength));
  return oracleBlur(data, width, height, rect, C.strengthFor(effect, strength));
}
const changedOutside = (before, after, width, rect) => {
  let count = 0;
  for (let i = 0; i < before.length; i += 4) {
    const index = i / 4;
    const x = index % width, y = Math.floor(index / width);
    const inside = x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
    if (inside) continue;
    if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2] || before[i + 3] !== after[i + 3]) count += 1;
  }
  return count;
};

// ---- Exported contract.
assert.equal(C.MIN_SIDE, 4);
assert.equal(C.MAX_STRENGTH, 40);
assert.equal(C.strengthFor('solid', 99), 0);
assert.equal(C.strengthFor('pixelate', 1), 2);
assert.equal(C.strengthFor('pixelate', 2.4), 2);
assert.equal(C.strengthFor('blur', 100), 40);
assert.equal(C.strengthFor('blur', ''), 2);
assert.equal(C.strengthFor('blur', 'abc'), 12);

// ---- Normalisation: any drag direction, clipped, minimum side.
assert.deepEqual(norm(200, 150, 50, 60, 640, 480), { x: 50, y: 60, w: 150, h: 90 });
assert.deepEqual(norm(50, 60, 200, 150, 640, 480), { x: 50, y: 60, w: 150, h: 90 });
assert.deepEqual(norm(0, 0, 4, 4, 4, 4), { x: 0, y: 0, w: 4, h: 4 });
assert.deepEqual(norm(-40, -30, 20, 10, 100, 100), { x: 0, y: 0, w: 20, h: 10 });
assert.deepEqual(norm(90, 90, 140, 140, 100, 100), { x: 90, y: 90, w: 10, h: 10 });
assert.deepEqual(norm(10, 10.4, 50.6, 60.4, 100, 100), { x: 10, y: 10, w: 41, h: 50 });
assert.equal(norm(0, 0, 3, 10, 100, 100), null, 'a three-pixel side is rejected');
assert.equal(norm(0, 0, 4, 4, 1, 1), null, 'a one-pixel image has no room');
assert.equal(norm(10, 10, 10, 40, 100, 100), null, 'a zero-width drag is rejected');
assert.equal(norm('abc', 0, 4, 4, 10, 10), null, 'non-numeric coordinates are rejected');
assert.equal(norm(5, 5, 9, 9, 0, 0), null, 'a zero-size image is rejected');
assert.equal(C.describe({ x: 50, y: 60, w: 150, h: 90 }, 2), 'Area 2: 150 x 90 px at (50, 60)');
assert.equal(C.describe({ x: 0, y: 0, w: 4, h: 4 }, 1), 'Area 1: 4 x 4 px at (0, 0)');

// ---- Solid black: every pixel inside, nothing outside, alpha forced opaque.
{
  const source = buffer(4, 4, Array.from({ length: 16 }, (_, i) => gray(i * 17)));
  const data = new Uint8ClampedArray(source);
  C.apply(data, 4, 4, { x: 1, y: 1, w: 2, h: 2 }, 'solid', 12);
  assert.equal(changedOutside(source, data, 4, { x: 1, y: 1, w: 2, h: 2 }), 0);
  assert.deepEqual(pixels(data, 16), [
    '#000000', '#111111', '#222222', '#333333',
    '#444444', '#000000', '#000000', '#777777',
    '#888888', '#000000', '#000000', '#bbbbbb',
    '#cccccc', '#dddddd', '#eeeeee', '#ffffff'
  ]);
  for (const index of [5, 6, 9, 10]) assert.equal(data[index * 4 + 3], 255);
  assert.equal(C.apply(source, 4, 4, { x: 1, y: 1, w: 2, h: 2 }, 'solid', 12), 4, 'four pixels were written');
}

// ---- Pixelate: block means, partial blocks average only the marked pixels.
{
  const ramp = Array.from({ length: 16 }, (_, i) => gray(i * 17));
  const data = buffer(4, 4, ramp);
  C.apply(data, 4, 4, { x: 0, y: 0, w: 4, h: 4 }, 'pixelate', 2);
  assert.deepEqual(pixels(data, 16), [
    '#2b2b2b', '#2b2b2b', '#4d4d4d', '#4d4d4d',
    '#2b2b2b', '#2b2b2b', '#4d4d4d', '#4d4d4d',
    '#b3b3b3', '#b3b3b3', '#d5d5d5', '#d5d5d5',
    '#b3b3b3', '#b3b3b3', '#d5d5d5', '#d5d5d5'
  ]);
  const block = buffer(6, 6, Array.from({ length: 36 }, (_, i) => gray(Math.round(i * 255 / 35))));
  const expected = oraclePixelate(block, 6, { x: 1, y: 1, w: 4, h: 4 }, 3);
  C.apply(block, 6, 6, { x: 1, y: 1, w: 4, h: 4 }, 'pixelate', 3);
  assert.deepEqual(pixels(block, 36), pixels(expected, 36));
  assert.equal(changedOutside(expected, block, 6, { x: 1, y: 1, w: 4, h: 4 }), 0);
  assert.equal(pixels(block, 36)[6], gray(Math.round(6 * 255 / 35)), 'the first outside pixel is untouched');
}

// ---- Blur: matches the naive oracle, flat images stay flat, spots spread
// symmetrically, and pixels outside the area are never written.
{
  const step = [];
  for (let y = 0; y < 4; y += 1) for (let x = 0; x < 4; x += 1) step.push(x < 2 ? gray(0) : gray(255));
  const data = buffer(4, 4, step);
  const expected = oracleBlur(data, 4, 4, { x: 0, y: 0, w: 4, h: 4 }, 2);
  C.apply(data, 4, 4, { x: 0, y: 0, w: 4, h: 4 }, 'blur', 2);
  assert.deepEqual(pixels(data, 16), ['#646464', '#767676', '#898989', '#9b9b9b', '#646464', '#767676', '#898989', '#9b9b9b', '#646464', '#767676', '#898989', '#9b9b9b', '#646464', '#767676', '#898989', '#9b9b9b']);
  assert.deepEqual(pixels(data, 16), pixels(expected, 16));

  const flat = buffer(8, 8, Array(64).fill(gray(64)));
  C.apply(flat, 8, 8, { x: 0, y: 0, w: 8, h: 8 }, 'blur', 40);
  assert.ok(pixels(flat, 64).every((value) => value === gray(64)), 'a flat image survives a maximum-radius blur');

  const spot = Array(81).fill(gray(0));
  spot[40] = gray(255);
  const spread = buffer(9, 9, spot);
  C.apply(spread, 9, 9, { x: 0, y: 0, w: 9, h: 9 }, 'blur', 2);
  const values = pixels(spread, 81);
  const red = Array.from({ length: 81 }, (_, i) => spread[i * 4]);
  assert.equal(red[40], Math.max(...red), 'the centre stays the brightest pixel');
  for (let y = 0; y < 9; y += 1) {
    for (let x = 0; x < 9; x += 1) {
      assert.equal(red[y * 9 + x], red[y * 9 + (8 - x)], 'horizontal symmetry at ' + y + ',' + x);
      assert.equal(red[y * 9 + x], red[(8 - y) * 9 + x], 'vertical symmetry at ' + y + ',' + x);
    }
  }
  assert.ok(values[0] !== values[40], 'the blur spreads the bright pixel');
  assert.ok(red[0] > 0 && red[0] < red[40], 'the corner is dimmer than the centre');
}

// ---- Seeded sweep: every effect matches the oracle, nothing outside moves.
const seeded = (() => {
  let state = 202612010038;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
})();
const effects = ['solid', 'pixelate', 'blur'];
let trials = 0;
for (let trial = 0; trial < 160; trial += 1) {
  const width = 4 + Math.floor(seeded() * 11);
  const height = 4 + Math.floor(seeded() * 11);
  const source = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    source[i * 4] = Math.floor(seeded() * 256);
    source[i * 4 + 1] = Math.floor(seeded() * 256);
    source[i * 4 + 2] = Math.floor(seeded() * 256);
    source[i * 4 + 3] = 255;
  }
  const w = 4 + Math.floor(seeded() * (width - 3));
  const h = 4 + Math.floor(seeded() * (height - 3));
  const rect = { x: Math.floor(seeded() * (width - w + 1)), y: Math.floor(seeded() * (height - h + 1)), w, h };
  const effect = effects[trial % effects.length];
  const strength = 2 + Math.floor(seeded() * 7);
  const expected = oracle(source, width, height, rect, effect, strength);
  const data = new Uint8ClampedArray(source);
  C.apply(data, width, height, rect, effect, strength);
  assert.deepEqual(pixels(data, width * height), pixels(expected, width * height), effect + ' oracle mismatch at trial ' + trial);
  assert.equal(changedOutside(source, data, width, rect), 0, 'outside pixels changed at trial ' + trial);
  for (let i = 0; i < data.length; i += 1) {
    assert.ok(Number.isInteger(data[i]) && data[i] >= 0 && data[i] <= 255, 'channel stayed in range at trial ' + trial);
  }
  trials += 1;
}
assert.equal(trials, 160, 'the seeded sweep ran');

// ---- The catalog record.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');
assert.equal(record.name, 'Image Redaction Tool');
assert.equal(record.category, 'Image');
assert.equal(record.subcategory, 'General');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.ok(record.method.length > 900, 'method paragraph describes the behaviour');
for (const needle of ['16 megapixels', '4 pixels', 'Solid black', 'Pixelate', 'box blur', 'toBlob', 'EXIF']) {
  assert.ok(record.method.includes(needle), 'method names ' + needle);
}
assert.equal(record.sources.length, 1);
assert.ok(/^https:\/\//.test(record.sources[0].url), 'source URL is https');
assert.ok(/box blur/i.test(record.sources[0].title), 'the blur kernel is cited');
assert.ok(record.sources[0].title.length > 60, 'source title is specific');
assert.equal(record.testCases.length, 23);
assert.equal(record.testCases.filter((test) => test.kind === 'golden').length, 10);
assert.equal(record.testCases.filter((test) => test.kind === 'boundary').length, 7);
assert.equal(record.testCases.filter((test) => test.kind === 'validation').length, 6);
assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
for (const tag of record.tags) assert.equal(tag, tag.toLowerCase(), 'tags are lowercase');
for (const tag of ['image', 'privacy', 'redaction', 'blur', 'pixelate']) {
  assert.ok(record.tags.includes(tag), 'tag present: ' + tag);
}

// ---- Catalog-wide uniqueness and the growth pins.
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
assert.equal(catalog.tools.length, 2909, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2647, 'public total');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Image').length, 73, 'Image count');

// ---- Replay every catalog case.
let replayed = 0;
for (const testCase of record.testCases) {
  const input = testCase.input;
  const expected = testCase.expected;
  if (input.kind === 'normalize') {
    const rect = norm(input.x0, input.y0, input.x1, input.y1, input.width, input.height);
    assert.deepEqual(rect, expected.rect, testCase.name);
  } else if (input.kind === 'describe') {
    assert.equal(C.describe(input.rect, input.index), expected.text, testCase.name);
  } else if (input.kind === 'strength') {
    assert.equal(C.strengthFor(input.effect, input.strength), expected.value, testCase.name);
  } else if (input.kind === 'apply') {
    const data = buffer(input.width, input.height, input.pixels);
    const original = new Uint8ClampedArray(data);
    C.apply(data, input.width, input.height, input.rect, input.effect, input.strength);
    if (expected.unchanged) {
      assert.deepEqual(pixels(data, input.width * input.height), input.pixels, testCase.name);
    } else {
      assert.deepEqual(pixels(data, input.width * input.height), expected.pixels, testCase.name);
      assert.equal(changedOutside(original, data, input.width, input.rect), 0, testCase.name + ': outside pixels');
    }
  } else {
    throw new Error('unknown case kind: ' + input.kind);
  }
  replayed += 1;
}
assert.equal(replayed, record.testCases.length);

// ---- Page contract: shared assets, labelled controls, no storage or network.
const markupIds = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
const requestedIds = [...html.matchAll(/getElementById\("([^"]+)"\)/g)].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.has(id), 'script looks up a missing element id: ' + id);
for (const id of ['effect', 'strength', 'file']) {
  const labelled = new RegExp('<label[^>]*\\bfor="' + id + '"').test(html) || new RegExp('aria-label', 'i').test(html);
  assert.ok(labelled, 'control has an accessible name: ' + id);
}
assert.ok(/id="stage"[^>]*tabindex="0"/.test(html), 'the canvas is focusable');
assert.ok(/aria-describedby="stage-hint"/.test(html), 'the canvas points at its keyboard hint');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="status"/.test(html), 'the status line is a live region');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main>/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/min-height:44px/.test(html), 'controls keep a touch-sized target');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/touch-action:none/.test(html), 'dragging does not scroll the page');
assert.ok(/pointerdown/.test(html) && /pointerup/.test(html), 'areas can be drawn with a pointer');
assert.ok(/addEventListener\("keydown"/.test(html), 'areas can be edited from the keyboard');
assert.ok(/event\.shiftKey/.test(html), 'Shift resizes the focused area');
assert.ok(/RedactionCore\.MIN_SIDE/.test(html), 'the minimum side is shared with the page');
assert.ok(/URL\.revokeObjectURL/.test(html), 'the download URL is released');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs');
assert.ok(!/<img\b|<iframe\b|@import/.test(html), 'no foreign assets');
assert.ok(!/class="back"|&larr;/.test(html), 'the shell owns the back link');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');

console.log('image redaction: 160 oracle-checked effects, 23 catalog cases and the page contract pass');
