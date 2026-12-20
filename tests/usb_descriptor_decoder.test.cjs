/* USB descriptor decoder: the byte layout, the little-endian fields, the class
   table, the endpoint interval arithmetic, the exact rejection messages, the
   page contract and every catalog case. The builder below writes descriptors
   from the documented field values, independently of the page's decoder. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const LIB = !!process.env.USB_DESCRIPTOR_LIB;

const root = path.resolve(__dirname, '..');
const slug = 'usb-descriptor-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* usb-core:start */';
const endMarker = '/* usb-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const coreText = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(coreText), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, RegExp, Array, module: {} };
vm.createContext(sandbox);
vm.runInContext(coreText + '\nmodule.exports = UsbCore;', sandbox);
const C = sandbox.module.exports;

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const failure = (text) => {
  try { C.decode(text); } catch (error) { return error.message; }
  return null;
};

// ---- An independent encoder, written from the byte map, not the decoder.
function deviceDescriptor(options) {
  const o = Object.assign({ length: 18, usb: 0x0200, cls: 0, sub: 0, proto: 0, maxPacket: 64,
    vid: 0x046d, pid: 0xc52b, device: 0x0100, sMan: 1, sProd: 2, sSer: 3, configs: 1 }, options);
  const b = Buffer.alloc(18, 0);
  b[0] = o.length; b[1] = 0x01;
  b[2] = o.usb & 0xFF; b[3] = (o.usb >> 8) & 0xFF;
  b[4] = o.cls; b[5] = o.sub; b[6] = o.proto; b[7] = o.maxPacket;
  b[8] = o.vid & 0xFF; b[9] = (o.vid >> 8) & 0xFF;
  b[10] = o.pid & 0xFF; b[11] = (o.pid >> 8) & 0xFF;
  b[12] = o.device & 0xFF; b[13] = (o.device >> 8) & 0xFF;
  b[14] = o.sMan; b[15] = o.sProd; b[16] = o.sSer; b[17] = o.configs;
  return b;
}

function endpointDescriptor(options) {
  const o = Object.assign({ address: 0x81, type: 3, sync: 0, usage: 0, size: 8,
    extra: 0, interval: 6, reserved: 0 }, options);
  const b = Buffer.alloc(7, 0);
  b[0] = 7; b[1] = 0x05;
  b[2] = o.address;
  b[3] = (o.type & 0x03) | ((o.sync & 0x03) << 2) | ((o.usage & 0x03) << 4);
  const packet = (o.size & 0x07FF) | ((o.extra & 0x03) << 11) | ((o.reserved & 0x07) << 13);
  b[4] = packet & 0xFF; b[5] = (packet >> 8) & 0xFF;
  b[6] = o.interval;
  return b;
}

function interfaceDescriptor(options) {
  const o = Object.assign({ number: 0, alternate: 0, cls: 3, sub: 1, proto: 1,
    str: 0, endpoints: [], declared: null }, options);
  const b = Buffer.alloc(9, 0);
  b[0] = 9; b[1] = 0x04;
  b[2] = o.number; b[3] = o.alternate;
  b[4] = o.declared == null ? o.endpoints.length : o.declared;
  b[5] = o.cls; b[6] = o.sub; b[7] = o.proto; b[8] = o.str;
  return Buffer.concat([b].concat(o.endpoints));
}

function configurationDescriptor(options) {
  const o = Object.assign({ value: 1, interfaces: [], attrs: 0x80, power: 50,
    declared: null, declaredInterfaces: null }, options);
  const children = Buffer.concat(o.interfaces);
  const total = 9 + children.length;
  const b = Buffer.alloc(9, 0);
  b[0] = 9; b[1] = 0x02;
  b[2] = total & 0xFF; b[3] = (total >> 8) & 0xFF;
  b[4] = o.declaredInterfaces == null ? o.interfaces.length : o.declaredInterfaces;
  b[5] = o.value; b[6] = 0; b[7] = o.attrs; b[8] = o.power;
  return Buffer.concat([b, children]);
}

function tree(deviceOptions, configOptions) {
  return Buffer.concat([deviceDescriptor(deviceOptions || {}), configurationDescriptor(configOptions || {})]);
}

// Independent interval arithmetic, straight from the specification's table.
function expectedInterval(type, interval, speed) {
  if (type === 'control' || type === 'bulk') return 'not used';
  if (!interval) return 'not used';
  const fmt = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(3))));
  if (speed === 'full') {
    if (type === 'interrupt') return interval + ' ms (full-speed frames)';
    const frames = 2 ** (interval - 1);
    return fmt(frames) + ' ms (' + frames + ' frame' + (frames === 1 ? '' : 's') + ')';
  }
  const micro = 2 ** (interval - 1);
  return fmt(micro / 8) + ' ms (' + micro + ' microframe' + (micro === 1 ? '' : 's') + ')';
}

const speedOf = (usb) => (usb >= 0x0300 ? 'superspeed' : usb >= 0x0200 ? 'high' : 'full');

if (!LIB) {
  // ---- The worked example on the page decodes field by field.
  const example = '12 01 10 01 00 00 00 08 34 12 78 56 00 01 01 02 03 01 09 02 20 00 01 01 00 a0 32 ' +
    '09 04 00 00 02 03 01 01 00 07 05 81 03 08 00 0a 07 05 02 03 08 00 0a';
  const worked = C.decode(example);
  assert.equal(worked.bytes, 50);
  assert.equal(worked.firstType, 'device');
  assert.equal(worked.speed, 'full');
  assert.equal(worked.device.usbVersion, '0x0110');
  assert.equal(worked.device.usbVersionText, '1.10');
  assert.equal(worked.device.vendorId, '0x1234');
  assert.equal(worked.device.productId, '0x5678');
  assert.equal(worked.device.deviceVersionText, '1.00');
  assert.equal(worked.device.maxPacketSize0, 8);
  assert.equal(worked.device.configurationsDeclared, 1);
  assert.equal(worked.device.stringIndexes.manufacturer, 1);
  assert.equal(worked.device.stringIndexes.product, 2);
  assert.equal(worked.device.stringIndexes.serial, 3);
  assert.equal(worked.configurations.length, 1);
  assert.equal(worked.configurations[0].totalLength, 32);
  assert.equal(worked.configurations[0].maxPowerRaw, 0x32);
  assert.equal(worked.configurations[0].maxPowerMilliAmps, 100);
  assert.equal(worked.configurations[0].powerUnit, 2);
  assert.equal(worked.configurations[0].selfPowered, false);
  assert.equal(worked.configurations[0].remoteWakeup, true);
  assert.equal(worked.interfaceCount, 1);
  assert.equal(worked.endpointCount, 2);
  assert.equal(worked.warnings.length, 0);
  assert.equal(worked.endpoints[0].address, '0x81');
  assert.equal(worked.endpoints[0].direction, 'IN');
  assert.equal(worked.endpoints[0].number, 1);
  assert.equal(worked.endpoints[0].type, 'interrupt');
  assert.equal(worked.endpoints[0].packetSize, 8);
  assert.equal(worked.endpoints[0].intervalText, '10 ms (full-speed frames)');
  assert.equal(worked.endpoints[1].direction, 'OUT');
  assert.equal(worked.endpoints[1].address, '0x02');

  // ---- The builder's fields survive the round trip.
  const full = tree({ usb: 0x0110, cls: 0x09, sub: 0, proto: 0, maxPacket: 8, vid: 0x05e3, pid: 0x0608, configs: 1 }, {
    value: 1, attrs: 0xe0, power: 0x32,
    interfaces: [interfaceDescriptor({ number: 0, cls: 0x09, sub: 0, proto: 1, endpoints: [
      endpointDescriptor({ address: 0x81, type: 3, size: 1, interval: 12 }),
      endpointDescriptor({ address: 0x82, type: 2, size: 64, interval: 0 })
    ] })]
  });
  const hub = C.decode(hex(full));
  assert.equal(hub.device.className, 'Hub');
  assert.equal(hub.device.vendorId, '0x05e3');
  assert.equal(hub.device.productId, '0x0608');
  assert.equal(hub.configurations[0].selfPowered, true);
  assert.equal(hub.configurations[0].remoteWakeup, true);
  assert.equal(hub.endpoints[1].type, 'bulk');
  assert.equal(hub.endpoints[1].intervalText, 'not used');

  // ---- The interval table, swept across every legal interval and speed.
  let swept = 0;
  for (const usb of [0x0110, 0x0200, 0x0300]) {
    const speed = speedOf(usb);
    for (const type of [1, 2, 3]) {
      const name = ['', 'isochronous', 'bulk', 'interrupt'][type];
      for (let interval = 0; interval <= 16; interval += 1) {
        const dump = tree({ usb }, { interfaces: [interfaceDescriptor({ endpoints: [
          endpointDescriptor({ address: 0x81, type, size: 8, interval })
        ] })] });
        const out = C.decode(hex(dump));
        assert.equal(out.endpoints[0].intervalText, expectedInterval(name, interval, speed),
          name + ' interval ' + interval + ' at ' + speed);
        swept += 1;
      }
    }
  }

  // ---- Every bMaxPower byte at both units, and the microframe transaction bits.
  for (const usb of [0x0200, 0x0310]) {
    const unit = usb >= 0x0300 ? 8 : 2;
    for (const power of [0, 1, 50, 250, 255]) {
      const out = C.decode(hex(tree({ usb }, { power, interfaces: [interfaceDescriptor({ endpoints: [] })] })));
      assert.equal(out.configurations[0].maxPowerMilliAmps, power * unit, 'power ' + power);
      assert.equal(out.configurations[0].powerUnit, unit);
    }
  }
  for (const extra of [0, 1, 2]) {
    const out = C.decode(hex(tree({ usb: 0x0200 }, { interfaces: [interfaceDescriptor({ endpoints: [
      endpointDescriptor({ address: 0x83, type: 1, size: 1024, extra, interval: 1 })
    ] })] })));
    assert.equal(out.endpoints[0].packetSize, 1024);
    assert.equal(out.endpoints[0].transactionsPerMicroframe, extra + 1);
    assert.equal(out.endpoints[0].synchronisation, 'none');
    assert.equal(out.endpoints[0].usage, 'data');
    assert.equal(out.endpoints[0].intervalText, '0.125 ms (1 microframe)');
  }

  // ---- Several configurations, and a configuration-only dump.
  const twoConfigs = Buffer.concat([
    deviceDescriptor({ configs: 2 }),
    configurationDescriptor({ value: 1, interfaces: [interfaceDescriptor({ endpoints: [endpointDescriptor({})] })] }),
    configurationDescriptor({ value: 2, power: 0, interfaces: [interfaceDescriptor({ number: 0, alternate: 0, endpoints: [] })] })
  ]);
  const multi = C.decode(hex(twoConfigs));
  assert.equal(multi.configurations.length, 2);
  assert.equal(multi.configurations[1].value, 2);
  assert.equal(multi.configurations[1].maxPowerMilliAmps, 0);
  assert.equal(multi.interfaceCount, 2);
  assert.equal(multi.endpointCount, 1);
  assert.equal(multi.warnings.length, 0);

  const lone = C.decode(hex(configurationDescriptor({ value: 3, power: 0x32, interfaces: [interfaceDescriptor({ endpoints: [endpointDescriptor({})] })] })));
  assert.equal(lone.device, null);
  assert.equal(lone.firstType, 'configuration');
  assert.equal(lone.speed, 'unknown');
  assert.equal(lone.configurations[0].maxPowerMilliAmps, 100);
  assert.equal(lone.warnings.length, 1);
  assert.ok(lone.warnings[0].includes('No device descriptor was given'));

  // ---- Warnings are reported, not hidden.
  const reserved = C.decode(hex(tree({}, {
    attrs: 0x00, power: 50,
    interfaces: [interfaceDescriptor({ declared: 2, endpoints: [
      endpointDescriptor({ address: 0x81, type: 3, size: 8, interval: 6, reserved: 1 }),
      endpointDescriptor({ address: 0x82, type: 3, size: 8, interval: 20 })
    ] })]
  })));
  const text = reserved.warnings.join(' | ');
  assert.ok(text.includes('bmAttributes bit 7 clear'), 'bit 7 warning');
  assert.ok(text.includes('sets reserved bits 15:13'), 'reserved packet bits warning');
  assert.ok(text.includes('outside the 1 to 16 a high-speed endpoint allows'), 'interval range warning');
  assert.equal(reserved.endpointCount, 2);

  const shortPacket = C.decode(hex(tree({ maxPacket: 7 }, {})));
  assert.ok(shortPacket.warnings.some((line) => line.includes('bMaxPacketSize0 is 7')));
  assert.equal(shortPacket.device.maxPacketSize0, 7);

  const mismatch = C.decode(hex(tree({ configs: 2 }, {})));
  assert.ok(mismatch.warnings.some((line) => line.includes('declares 2 configurations and the dump carries 1')));

  const truncated = C.decode(hex(Buffer.concat([deviceDescriptor({}), configurationDescriptor({ interfaces: [interfaceDescriptor({})] }).slice(0, 9)])));
  assert.ok(truncated.warnings.some((line) => line.includes('remain, so the walk stops at the end of the dump')));

  const outside = C.decode(hex(Buffer.concat([tree({}), Buffer.from([0x04, 0x03, 0x09, 0x04])])));
  assert.ok(outside.warnings.some((line) => line.includes('type 0x03 (string)') && line.includes('outside a configuration')));

  // ---- Exact rejections.
  assert.equal(failure(''), 'Paste a USB descriptor dump as hexadecimal bytes.');
  assert.equal(failure('   '), 'Paste a USB descriptor dump as hexadecimal bytes.');
  assert.equal(failure('12 zz'), '"zz" is not hexadecimal. Use pairs of hexadecimal digits, with optional 0x prefixes.');
  assert.equal(failure('0x12 0x0'), 'The hexadecimal text has 3 digits, so the last byte is incomplete.');
  assert.equal(failure('05'), 'A descriptor needs at least 2 bytes: the length and the type.');
  assert.equal(failure('01 01'), 'A descriptor length of 1 is impossible; the first byte is at least 2.');
  assert.equal(failure('22 22 22'), 'This starts with descriptor type 0x22; paste a device or configuration descriptor.');
  assert.equal(failure('12 01 00 02'), 'The descriptor at byte 0 says 18 bytes, but only 4 remain.');
  assert.equal(failure(hex(deviceDescriptor({ length: 16 }))),
    'A device descriptor is 18 bytes; this one says 16.');
  assert.equal(failure(hex(Buffer.from([0x0a, 0x02, 0x0a, 0x00, 0x01, 0x01, 0x00, 0x80, 0x32, 0x00]))),
    'A configuration descriptor is 9 bytes; this one says 10.');
  assert.equal(failure(hex(deviceDescriptor({})) + ' ' + hex(Buffer.from([0x04, 0x05, 0x81, 0x03]))),
    'After the device descriptor the chain must continue with a configuration descriptor, not type 0x05.');
  assert.equal(failure(hex(Buffer.from([0x09, 0x02, 0x08, 0x00, 0x01, 0x01, 0x00, 0x80, 0x32]))),
    'A configuration descriptor is at least 9 bytes; this one says 8.');
  assert.equal(failure(hex(Buffer.concat([
    Buffer.from([0x09, 0x02, 0x10, 0x00, 0x01, 0x01, 0x00, 0x80, 0x32]),
    Buffer.from([0x07, 0x05, 0x81, 0x03, 0x08, 0x00, 0x06])
  ]))), 'An endpoint descriptor appears at byte 9 before any interface descriptor.');

  // ---- Page markup: the documented contract.
  for (const id of ['usb-form', 'usb-text', 'err', 'out', 'example', 'clear']) {
    assert.ok(html.includes(`id="${id}"`), 'missing element #' + id);
  }
  assert.ok(/<label for="usb-text">/.test(html), 'the input has a label');
  assert.ok(/id="out"[^>]*aria-live="polite"/.test(html), 'the result is announced');
  assert.ok(/role="alert"/.test(html), 'errors are announced');
  assert.ok(/<button type="submit">/.test(html), 'the decode button submits');
  assert.ok(/<button type="button" class="ghost" id="example"/.test(html), 'the example is a plain button');
  assert.ok(/<button type="button" class="ghost" id="clear"/.test(html), 'clear is a plain button');
  assert.ok(!/\son(click|change|input|submit|load)=/.test(html), 'no inline event handlers');
  assert.ok(!/fetch\(|XMLHttpRequest|localStorage|sessionStorage|navigator\.sendBeacon/.test(html),
    'the page makes no network or storage calls');
  assert.ok(!/<script[^>]+src="https?:/.test(html), 'no third-party scripts');
  assert.ok(html.includes('/assets/theme-init.js'), 'the theme is applied before paint');
  assert.ok(html.includes('/assets/style.css'), 'the shared stylesheet is used');
  assert.ok(html.includes('/assets/app.js'), 'the shared header is loaded');
  assert.ok(html.includes('@media (max-width:560px)'), 'the layout reflows for phones');
  assert.ok(html.includes('@media (max-width:640px)'), 'the endpoint table stacks on phones');
  assert.ok(html.includes('data-label'), 'the stacked cells carry their labels');
  assert.ok(html.includes('min-height:44px'), 'controls keep a 44 px target');
  assert.ok(/addEventListener\("keydown"/.test(html) && /event\.ctrlKey \|\| event\.metaKey/.test(html),
    'Ctrl+Enter decodes from the textarea');

  // ---- Catalog record and every case in it must agree with the core.
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
  const pageDirs = fs.readdirSync(path.join(root, 'frontend', 'tools'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).length;
  assert.equal(catalog.tools.filter((tool) => tool.listed !== false).length, pageDirs,
    'every listed tool record has a page');
  const record = catalog.tools.find((tool) => tool.slug === slug);
  assert.ok(record, 'catalog record missing');
  assert.equal(record.name, 'USB Descriptor Decoder');
  assert.equal(record.category, 'System');
  assert.equal(record.subcategory, 'Analysis & validation');
  assert.equal(record.risk, 'low');
  assert.equal(record.maturity, 'draft');
  assert.equal(record.listed, true);
  assert.equal(record.reviewedAt, null);
  assert.equal(record.legacyCategory, null);
  assert.equal(new Set(record.tags).size, record.tags.length, 'tags are unique');
  assert.equal(new Set(record.aliases).size, record.aliases.length, 'aliases are unique');
  assert.ok(record.tags.includes('usb'));
  assert.ok(record.tags.includes('descriptor'));
  assert.ok(record.aliases.includes('USB Descriptor Parser'));
  assert.ok(record.method.length > 1200, 'the method documents the layout and its limits');
  for (const phrase of ['bMaxPower', 'bInterval', 'little-endian', 'no network']) {
    assert.ok(record.method.includes(phrase), 'method states ' + phrase);
  }
  assert.equal(record.sources.length, 3, 'sources are cited');
  for (const source of record.sources) assert.match(source.url, /^https:\/\//);
  assert.ok(record.sources.some((source) => source.title.includes('USB 2.0 Specification')));
  assert.ok(record.sources.some((source) => source.title.includes('Defined Class Codes')));
  assert.equal(catalog.tools.length, 3097, 'catalog records');
  assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2835, 'public tools');
  assert.equal(catalog.tools.filter((tool) => tool.category === 'System').length, 81, 'System count');
  assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'one record');
  assert.equal(catalog.tools.filter((tool) => tool.name === record.name).length, 1, 'one name');
  assert.equal(catalog.tools.filter((tool) => (tool.tags || []).includes('usb-descriptor')).length, 1, 'one usb-descriptor tag');

  function compare(actual, expected, where) {
    if (Array.isArray(expected)) {
      assert.ok(Array.isArray(actual), where + ': not an array');
      assert.equal(actual.length, expected.length, where + ': length');
      expected.forEach((item, index) => compare(actual[index], item, where + '[' + index + ']'));
      return;
    }
    if (expected && typeof expected === 'object') {
      assert.ok(actual && typeof actual === 'object', where + ': not an object');
      for (const key of Object.keys(expected)) compare(actual[key], expected[key], where + '.' + key);
      return;
    }
    assert.deepEqual(actual, expected, where);
  }

  assert.ok(record.testCases.length >= 20, 'catalog case count');
  assert.ok(record.testCases.filter((testCase) => testCase.kind === 'golden').length >= 6);
  assert.ok(record.testCases.filter((testCase) => testCase.kind === 'boundary').length >= 5);
  assert.ok(record.testCases.filter((testCase) => testCase.kind === 'validation').length >= 8);
  for (const testCase of record.testCases) {
    const input = typeof testCase.input === 'string' ? testCase.input : testCase.input.hex;
    if (testCase.kind === 'validation') {
      assert.equal(failure(input), testCase.expected.error, testCase.name);
      continue;
    }
    compare(C.decode(input), testCase.expected, testCase.name);
  }

  console.log(slug + ': ' + record.testCases.length + ' catalog cases, ' + swept + ' swept intervals, ' +
    'the class table, the power units and the page contract pass');
}

module.exports = { C, hex, tree, deviceDescriptor, configurationDescriptor, interfaceDescriptor, endpointDescriptor, expectedInterval, speedOf };
