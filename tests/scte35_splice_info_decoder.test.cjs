/* SCTE-35 splice info decoder: the section parser against the eight sample
   messages printed in ANSI/SCTE 35-1 2023r2 section 14, a CRC-32 check value,
   the catalog cases, the refusals, uniqueness and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'scte35-splice-info-decoder';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record exists');

const startMarker = '/* scte35-core:start */';
const endMarker = '/* scte35-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { Math, Number, String, Object, JSON, Array, Error, RegExp, isFinite, parseInt, module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = Scte35Core;', sandbox);
const C = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));
const hx = (input) => ({ format: 'hex', input });

// ---------- The standard's eight sample messages, section 14.1 to 14.8.
const S1 = '0xFC3034000000000000FFFFF00506FE72BD0050001E021C435545494800008E7FCF0001A599B00808000000002CA0A18A3402009AC9D17E';
const S2 = '0xFC302F000000000000FFFFF014054800008F7FEFFE7369C02EFE0052CCF500000000000A0008435545490000013562DBA30A';
const S3 = '0xFC302F000000000000FFFFF00506FE746290A000190217435545494800008E7F9F0808000000002CA0A18A350200A9CC6758';
const S4 = '0xFC3048000000000000FFFFF00506FE7A4D88B60032021743554549480000187F9F0808000000002CCBC344110000021743554549480000197F9F0808000000002CA4DBA01000009972E343';
const S5 = '0xFC302F000000000000FFFFF00506FEAEBFFF640019021743554549480000087F9F0808000000002CA56CF5170000951DB0A8';
const S6 = '0xFC3048000000000000FFFFF00506FE932E380B00320217435545494800000A7F9F0808000000002CA0A1E3180000021743554549480000097F9F0808000000002CA0A18A110000B4217EB0';
const S7 = '0xFC302F000000000000FFFFF00506FEAEF17C4C0019021743554549480000077F9F0808000000002CA56C97110000C4876A2E';
const S8 = '0xFC3061000000000000FFFFF00506FEA8CD44ED004B021743554549480000AD7F9F0808000000002CB2D79D350200021743554549480000267F9F0808000000002CB2D79D110000021743554549480000277F9F0808000000002CB2D7B31000008A18869F';
const SPEC = [S1, S2, S3, S4, S5, S6, S7, S8];
const S1_B64 = '/DA0AAAAAAAA///wBQb+cr0AUAAeAhxDVUVJSAAAjn/PAAGlmbAICAAAAAAsoKGKNAIAmsnRfg==';

// ---------- Vectors built from the bit tables (fields written independently).
const V = {
  privateCmd: '0xFC301800000000000000123007FF544553540102030000FCF45EBB',
  insertComponents: '0xFC302900000000000000FFF01805010203047FAF0201FE00015F90027F7E003DCC5000030102000072294752',
  insertAdjustWrap: '0xFC30200001FFF2446000FFF00F050A0B0C0D7FCFFE0006DDD0000400000000BFD0BC64',
  segComponentAdId: '0xFC304100000000000000FFF00506FE00895440002B022943554549112233447F7F0105FE00015F9000007B98A0030C414243443030303130303048360102030442741678',
  privateDescriptor: '0xFC302000000000000000FFF00506FE00015F90000A0A0841434D45DEADBEEFEC8042C5',
  segCancel: '0xFC302100000000000000FFF00506FE0002BF20000B02094355454955667788FFC2C877D8',
  insertCancel: '0xFC301600000000000000FFF0050500000007FF00007507E74A',
  alignmentStuffing: '0xFC301300000000000000000000000000AABB59D91A6D',
  fourDescriptors: '0xFC304E00000000000000FFF00506FE000DBBA00038000843554549000001350109435545492D7F393923020F43554549000000997F8C00002200000310435545490000677485801DCD65000025B4E47D2B',
  trailingFF: '0xFC301100000000000000FFF0000000007A4FBFFFFFFF',
  insertNoTime: '0xFC301C00000000000000FFF00B05010203057FCF7F0006000000008C5B4375',
  insertLenFFF: '0xFC302000000000000000FFFFFF050A0B0C0E7FCFFE0002BF20000000000000A77E2356',
  cmdLenMismatch: '0xFC301600000000000000FFF01006FE00015F90000025F4684A',
  badCrc: '0xFC301100000000000000FFF00000000000000000',
  errBadTable: '0xFD301100000000000000FFF0000000007A4FBFFF',
  errTrailing: '0xFC301100000000000000FFF0000000007A4FBFFFAABB',
  errEncrypted: '0xFC301600860000000000FFF00506FE00015F900000B8C9949F',
  errProtocol: '0xFC301101000000000000FFF00000000092EBE9FA',
  errSchedule: '0xFC301100000000000000FFF0000400007D2D0DE3',
  errUnknown: '0xFC301100000000000000FFF00009000075527740',
  errShort: '0xFC301100000000000000',
  errDescLoop: '0xFC301600000000000000FFF00506FE00015F9000100AF056B0',
  errDescShort: '0xFC301A00000000000000FFF00506FE00015F90000400020002F17B47A7',
  errDescFields: '0xFC301E00000000000000FFF00506FE00015F9000080006435545490001DB139698',
  errDescTruncated: '0xFC301A00000000000000FFF00506FE00015F900004020443551CCF4CF1',
  errLenSmall: '0xFC301000000000000000FFF0000000007A4FBFFF',
  errLenMax: '0xFC3FFE00000000000000FFF0000000007A4FBFFF',
  errCmdTruncated: '0xFC301300000000000000FFF0020500000000E8FE5164',
  errPrivateLen: '0xFC301500000000000000FFFFFFFF414243440000EB49911F',
  errTiny: '0xFC30'
};

// ---------- Exported contract.
assert.deepEqual(plain(Object.keys(C).sort()),
  ['COMMAND_TYPES', 'DEFAULTS', 'DESCRIPTOR_TAGS', 'DEVICE_RESTRICTIONS', 'ERRORS', 'LIMITS', 'SAP_TYPES',
   'SEGMENTATION_TYPES', 'SUB_SEGMENT_TYPES', 'UPID_TYPES', 'base64Bytes', 'crc32', 'decode', 'hexBytes', 'secondsText']);
assert.deepEqual(plain(C.DEFAULTS), { format: 'hex', input: S2 });
assert.deepEqual(plain(C.LIMITS), { maxSectionLength: 4093, minSectionLength: 17, ptsModulus: 8589934592, clock: 90000 });
assert.deepEqual(plain(C.COMMAND_TYPES), { 0: 'splice_null', 4: 'splice_schedule', 5: 'splice_insert', 6: 'time_signal', 7: 'bandwidth_reservation', 255: 'private_command' });
assert.deepEqual(plain(C.DESCRIPTOR_TAGS), { 0: 'Avail descriptor', 1: 'DTMF descriptor', 2: 'Segmentation descriptor', 3: 'Time descriptor', 4: 'Audio descriptor' });
assert.deepEqual(plain(C.DEVICE_RESTRICTIONS), ['Restrict group 0', 'Restrict group 1', 'Restrict group 2', 'None']);
assert.deepEqual(plain(C.SUB_SEGMENT_TYPES), [48, 50, 52, 54, 56, 58, 68, 70]);
assert.equal(Object.keys(C.SEGMENTATION_TYPES).length, 48, 'segmentation type names');
assert.equal(Object.keys(C.UPID_TYPES).length, 18, 'upid type names');
assert.equal(C.SAP_TYPES[3], 'SAP type not specified');
assert.equal(C.SEGMENTATION_TYPES[52], 'Provider placement opportunity start');
assert.equal(C.SEGMENTATION_TYPES[54], 'Distributor placement opportunity start');
assert.equal(C.SEGMENTATION_TYPES[80], 'Network start');
assert.equal(C.UPID_TYPES[8], 'TI (AiringID)');
assert.equal(C.UPID_TYPES[16], 'UUID');
assert.equal(C.SEGMENTATION_TYPES[0x35], 'Provider placement opportunity end');
assert.equal(C.SEGMENTATION_TYPES[0x36], 'Distributor placement opportunity start');
assert.equal(C.SEGMENTATION_TYPES[0x37], 'Distributor placement opportunity end');
assert.equal(C.SEGMENTATION_TYPES[0x17], 'Program overlap start');
assert.equal(C.UPID_TYPES[0x0f], 'URI');

// ---------- CRC-32/MPEG-2 check value and helpers.
assert.equal(C.crc32([0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39], 9), 0x0376e6e7, 'CRC-32/MPEG-2 check 123456789');
assert.equal(C.secondsText(90000), '1.000000');
assert.equal(C.secondsText(0), '0.000000');
assert.equal(C.secondsText(1924989008), '21388.766756');
assert.deepEqual(plain(C.hexBytes('0xFC30')), [0xfc, 0x30]);
assert.deepEqual(plain(C.hexBytes('fc 30')), [0xfc, 0x30]);
assert.deepEqual(plain(C.base64Bytes('LzA=')), [0x2f, 0x30]);
assert.deepEqual(plain(C.base64Bytes('LzA')), [0x2f, 0x30], 'missing padding is accepted');
assert.throws(() => C.hexBytes('0xFC3'), new RegExp(C.ERRORS.hex));
assert.throws(() => C.hexBytes('0xZZ'), new RegExp(C.ERRORS.hex));
assert.throws(() => C.base64Bytes('not base64!!'), new RegExp(C.ERRORS.base64));

function testCrc(bytes){
  let crc = 0xffffffff;
  for (const byte of bytes){
    crc = (crc ^ (byte << 24)) >>> 0;
    for (let i = 0; i < 8; i += 1){
      crc = (crc & 0x80000000) ? ((((crc << 1) >>> 0) ^ 0x04c11db7) >>> 0) : ((crc << 1) >>> 0);
    }
  }
  return crc >>> 0;
}

// ---------- The eight printed samples: values read from section 14 of the standard.
const printed = [
  { cmd: 'time_signal', section: 52, bytes: 55, pts: '21388.766756', crc: '0x9ac9d17e', types: [52], upids: ['0x000000002ca0a18a'] },
  { cmd: 'splice_insert', section: 47, bytes: 50, pts: '21514.559089', crc: '0x62dba30a', types: [], upids: [] },
  { cmd: 'time_signal', section: 47, bytes: 50, pts: '21695.740089', crc: '0xa9cc6758', types: [53], upids: ['0x000000002ca0a18a'] },
  { cmd: 'time_signal', section: 72, bytes: 75, pts: '22798.906911', crc: '0x9972e343', types: [17, 16], upids: ['0x000000002ccbc344', '0x000000002ca4dba0'] },
  { cmd: 'time_signal', section: 47, bytes: 50, pts: '32575.759333', crc: '0x951db0a8', types: [23], upids: ['0x000000002ca56cf5'] },
  { cmd: 'time_signal', section: 72, bytes: 75, pts: '27436.441722', crc: '0xb4217eb0', types: [24, 17], upids: ['0x000000002ca0a1e3', '0x000000002ca0a18a'] },
  { cmd: 'time_signal', section: 47, bytes: 50, pts: '32611.795333', crc: '0xc4876a2e', types: [17], upids: ['0x000000002ca56c97'] },
  { cmd: 'time_signal', section: 97, bytes: 100, pts: '31466.942367', crc: '0x8a18869f', types: [53, 17, 16], upids: ['0x000000002cb2d79d', '0x000000002cb2d79d', '0x000000002cb2d7b3'] }
];
SPEC.forEach((hex, index) => {
  const want = printed[index];
  const r = C.decode(hx(hex));
  const bytes = C.hexBytes(hex);
  assert.equal(r.spliceCommandName, want.cmd, 'sample ' + (index + 1) + ' command');
  assert.equal(r.sectionLength, want.section, 'sample ' + (index + 1) + ' section_length');
  assert.equal(r.byteLength, want.bytes, 'sample ' + (index + 1) + ' total length');
  assert.equal(r.tier, '0xfff', 'sample ' + (index + 1) + ' tier');
  assert.equal(r.ptsAdjustmentTicks, 0);
  assert.equal(r.ptsAdjustmentSeconds, '0.000000');
  assert.equal(r.crcDeclared, want.crc, 'sample ' + (index + 1) + ' CRC from the standard');
  assert.equal(r.crcValid, true, 'sample ' + (index + 1) + ' CRC valid');
  assert.equal(BigInt(r.crcComputed), BigInt(want.crc));
  assert.equal(testCrc(bytes.slice(0, bytes.length - 4)), Number(BigInt(want.crc)), 'sample ' + (index + 1) + ' CRC recomputed');
  assert.equal(r.trailingStuffing, 0, 'sample ' + (index + 1) + ' no trailing bytes');
  assert.equal(r.alignmentStuffing, 0, 'sample ' + (index + 1) + ' no alignment stuffing');
  assert.equal(r.warnings.filter((w) => /CRC/.test(w)).length, 0);
  if (want.cmd === 'time_signal'){
    assert.equal(r.command.ptsSeconds, want.pts, 'sample ' + (index + 1) + ' PTS in seconds');
    assert.equal(r.command.adjustedSeconds, want.pts, 'sample ' + (index + 1) + ' adjusted PTS');
  } else {
    assert.equal(r.command.eventId, '0x4800008f');
    assert.equal(r.command.ptsSeconds, want.pts);
    assert.equal(r.command.durationSeconds, '60.293567');
    assert.equal(r.command.breakAutoReturn, true);
    assert.equal(r.dispatched, undefined);
  }
  assert.deepEqual(plain(r.descriptors.filter((d) => d.tag === 2).map((d) => d.typeId)), want.types, 'sample ' + (index + 1) + ' segmentation types');
  assert.deepEqual(plain(r.descriptors.filter((d) => d.tag === 2).map((d) => d.upidHex)), want.upids, 'sample ' + (index + 1) + ' UPIDs');
});
assert.equal(C.decode(hx(S2)).descriptors[0].providerAvailId, 309, '14.2 avail descriptor prints 0x135');
assert.equal(C.decode(hx(S1)).descriptors[0].durationSeconds, '307.000000', '14.1 segmentation duration');
assert.equal(C.decode(hx(S1)).descriptors[0].durationTicks, 27630000);
assert.equal(C.decode(hx(S1)).descriptors[0].deviceRestrictions, 3);
assert.deepEqual(plain(C.decode(hx(S1)).descriptors[0].upidText), null);
assert.equal(C.decode(hx(S4)).note, '2 descriptors: Segmentation descriptor (Program end); Segmentation descriptor (Program start).');
assert.equal(C.decode(hx(S8)).note, '3 descriptors: Segmentation descriptor (Provider placement opportunity end); Segmentation descriptor (Program end); Segmentation descriptor (Program start).');

// ---------- Hex and base64 are the same section.
const fromHex = C.decode(hx(S1));
const fromBase64 = C.decode({ format: 'base64', input: S1_B64 });
assert.equal(fromBase64.format, 'base64');
assert.deepEqual(plain({ ...fromBase64, format: 'hex' }), plain(fromHex), 'base64 and hex decode identically');

// ---------- Trailing 0xFF stuffing never changes the decode.
for (const hex of SPEC){
  const base = C.decode(hx(hex));
  for (const pad of [1, 2, 4]){
    const padded = C.decode(hx(hex + 'FF'.repeat(pad)));
    assert.equal(padded.trailingStuffing, pad, 'stuffed trailing byte count');
    assert.deepEqual(plain({ ...padded, trailingStuffing: 0 }), plain(base), 'trailing stuffing is ignored');
  }
}
// Any shorter prefix is refused.
for (const hex of SPEC){
  const body = hex.slice(2);
  for (let cut = 1; cut < body.length; cut += 2){
    assert.throws(() => C.decode(hx('0x' + body.slice(0, cut))), /./, 'truncated prefix ' + cut + ' of ' + hex.slice(2, 12));
  }
}
// Header mutations are refused with the field named.
{
  const bytes = C.hexBytes(S2);
  const badTable = bytes.slice(); badTable[0] = 0xfa;
  assert.throws(() => C.decode(hx('0x' + badTable.map((b) => b.toString(16).padStart(2, '0')).join(''))),
    /^Error: table_id must be 0xFC; this section starts with 0xfa\.$/);
  const badProto = bytes.slice(); badProto[3] = 2;
  assert.throws(() => C.decode(hx('0x' + badProto.map((b) => b.toString(16).padStart(2, '0')).join(''))),
    /protocol_version is 2; only version 0 is defined\./);
  const encrypted = bytes.slice(); encrypted[4] = encrypted[4] | 0x80;
  assert.throws(() => C.decode(hx('0x' + encrypted.map((b) => b.toString(16).padStart(2, '0')).join(''))),
    new RegExp(C.ERRORS.encrypted.replace(/[.]/g, '\\.')));
}

// ---------- splice_insert details beyond the standard's examples.
{
  const comp = C.decode(hx(V.insertComponents));
  assert.equal(comp.command.programSplice, false);
  assert.equal(comp.command.components.length, 2);
  assert.equal(comp.command.components[0].tag, 1);
  assert.equal(comp.command.components[0].ptsTicks, 90000);
  assert.equal(comp.command.components[0].ptsSeconds, '1.000000');
  assert.equal(comp.command.components[1].timeSpecified, false);
  assert.equal(comp.command.components[1].ptsSeconds, null);
  assert.equal(comp.command.durationTicks, 4050000);
  assert.equal(comp.command.breakAutoReturn, false);
  assert.equal(comp.command.uniqueProgramId, 3);
  assert.equal(comp.command.availNum, 1);
  assert.equal(comp.command.availsExpected, 2);
  const adj = C.decode(hx(V.insertAdjustWrap));
  assert.equal(adj.ptsAdjustmentTicks, 8589034592);
  assert.equal(adj.ptsAdjustmentSeconds, '95433.717689');
  assert.equal(adj.command.ptsTicks, 450000);
  assert.equal(adj.command.ptsSeconds, '5.000000');
  assert.equal(adj.command.adjustedSeconds, '95438.717689');
  const cancelled = C.decode(hx(V.insertCancel));
  assert.equal(cancelled.command.cancel, true);
  assert.equal(cancelled.command.length, 5);
  assert.equal(cancelled.command.outOfNetwork, null);
  assert.equal(cancelled.sub, 'Event 0x00000007 cancelled');
  const noTime = C.decode(hx(V.insertNoTime));
  assert.equal(noTime.command.timeSpecified, false);
  assert.equal(noTime.command.length, 11);
  assert.equal(noTime.command.ptsTicks, null);
  const fff = C.decode(hx(V.insertLenFFF));
  assert.equal(fff.spliceCommandLength, 4095);
  assert.equal(fff.command.length, 15);
  assert.equal(fff.warnings.length, 0, '0xfff length does not warn');
  const mismatch = C.decode(hx(V.cmdLenMismatch));
  assert.equal(mismatch.spliceCommandLength, 16);
  assert.equal(mismatch.warnings[0], 'splice_command_length is 16 but the command decodes to 5 bytes.');
  const priv = C.decode(hx(V.privateCmd));
  assert.equal(priv.command.identifierText, 'TEST');
  assert.equal(priv.command.dataHex, '0x010203');
  assert.equal(priv.spliceCommandType, 255);
}

// ---------- Descriptor details.
{
  const seg = C.decode(hx(V.segComponentAdId)).descriptors[0];
  assert.equal(seg.programSegmentation, false);
  assert.equal(seg.components.length, 1);
  assert.equal(seg.components[0].tag, 5);
  assert.equal(seg.components[0].ptsOffsetTicks, 90000);
  assert.equal(seg.upidType, 3);
  assert.equal(seg.upidText, 'ABCD0001000H');
  assert.equal(seg.upidLength, 12);
  assert.equal(seg.typeId, 54);
  assert.equal(seg.subSegmentNum, 3);
  assert.equal(seg.subSegmentsExpected, 4);
  const four = C.decode(hx(V.fourDescriptors));
  assert.equal(four.descriptors.length, 4);
  assert.equal(four.descriptors[0].providerAvailId, 309);
  assert.equal(four.descriptors[1].preroll, 45);
  assert.equal(four.descriptors[1].prerollSeconds, '4.5');
  assert.equal(four.descriptors[1].chars, '99#');
  assert.equal(four.descriptors[2].deliveryNotRestricted, false);
  assert.equal(four.descriptors[2].deviceRestrictions, 0);
  assert.equal(four.descriptors[2].typeId, 34);
  assert.equal(four.descriptors[2].upidLength, 0);
  assert.equal(four.descriptors[3].taiSeconds, 1735689600);
  assert.equal(four.descriptors[3].taiNanos, 500000000);
  assert.equal(four.descriptors[3].utcOffset, 37);
  const cancelled = C.decode(hx(V.segCancel)).descriptors[0];
  assert.equal(cancelled.cancel, true);
  assert.equal(cancelled.typeId, null);
  const priv = C.decode(hx(V.privateDescriptor)).descriptors[0];
  assert.equal(priv.name, 'Private descriptor');
  assert.equal(priv.identifier, 'ACME');
  assert.equal(priv.bodyHex, '0xdeadbeef');
  const short = C.decode(hx(S1)).descriptors[0];
  assert.equal(short.subSegmentNum, null, 'a 0x34 descriptor without sub-segment bytes stays null');
  assert.ok(C.decode(hx(S1)).warnings.some((w) => /no sub-segment fields/.test(w)));
  // Every known descriptor's tag, name set and identifier.
  for (const d of C.decode(hx(V.fourDescriptors)).descriptors){
    assert.equal(d.identifier, 'CUEI');
    assert.ok(['Avail descriptor', 'DTMF descriptor', 'Segmentation descriptor', 'Time descriptor'].includes(d.name));
  }
}

// ---------- Boundary behaviour: stuffing, CRC mismatch, 0xfff length.
assert.equal(C.decode(hx(V.alignmentStuffing)).alignmentStuffing, 2);
assert.equal(C.decode(hx(V.alignmentStuffing)).sub, 'No command payload');
assert.equal(C.decode(hx(V.trailingFF)).trailingStuffing, 2);
const badCrc = C.decode(hx(V.badCrc));
assert.equal(badCrc.crcValid, false);
assert.equal(badCrc.crcDeclared, '0x00000000');
assert.equal(badCrc.crcComputed, '0x7a4fbfff');
assert.equal(badCrc.note, 'No splice descriptors. CRC-32 mismatch: the section declares 0x00000000 but the computed value is 0x7a4fbfff.');

// ---------- Refusals: exact messages.
assert.throws(() => C.decode({ format: 'bin', input: S1 }), /^Error: Choose Hex or Base64\.$/);
assert.throws(() => C.decode({ format: 'hex', input: '' }), /^Error: Paste a splice_info_section as hex or base64\.$/);
assert.throws(() => C.decode({ format: 'hex', input: '  ' }), /^Error: Paste a splice_info_section as hex or base64\.$/);
assert.throws(() => C.decode({ format: 'hex', input: '0xFC3' }), /^Error: Hex input must be an even number of digits using 0-9 and a-f\.$/);
assert.throws(() => C.decode({ format: 'base64', input: 'not base64!!' }), /^Error: Base64 input is not valid\.$/);
const exact = [
  [V.errTiny, 'A splice_info_section is at least 20 bytes long.'],
  [V.errBadTable, 'table_id must be 0xFC; this section starts with 0xfd.'],
  [V.errShort, 'section_length is 17; the input holds 10 bytes, not 20.'],
  [V.errLenSmall, 'section_length is 16; a splice_info_section needs at least 17 bytes after the header.'],
  [V.errLenMax, 'section_length 4094 exceeds the 4093-byte maximum.'],
  [V.errTrailing, '2 bytes follow the section and are not 0xFF stuffing.'],
  [V.errProtocol, 'protocol_version is 1; only version 0 is defined.'],
  [V.errEncrypted, 'encrypted_packet is set; this decoder does not decrypt sections.'],
  [V.errSchedule, 'splice_schedule (0x04) is deprecated and is not decoded here.'],
  [V.errUnknown, 'Unknown splice command type 0x09.'],
  [V.errCmdTruncated, 'The splice command runs past the end of the section.'],
  [V.errPrivateLen, 'private_command needs a defined splice_command_length.'],
  [V.errDescLoop, 'descriptor_loop_length is 16 but only 0 bytes remain before the CRC_32.'],
  [V.errDescShort, 'Descriptor 1 is shorter than the 4-byte identifier.'],
  [V.errDescFields, 'Descriptor 1 is shorter than its fields claim.'],
  [V.errDescTruncated, 'Descriptor 1 runs past the descriptor loop.']
];
for (const [hex, message] of exact){
  let caught = null;
  try { C.decode(hx(hex)); } catch (error){ caught = error.message; }
  assert.equal(caught, message, 'refusal for ' + hex.slice(0, 24));
}
assert.equal(C.ERRORS.empty, 'Paste a splice_info_section as hex or base64.');
assert.equal(C.ERRORS.format, 'Choose Hex or Base64.');
assert.equal(C.ERRORS.hex, 'Hex input must be an even number of digits using 0-9 and a-f.');
assert.equal(C.ERRORS.base64, 'Base64 input is not valid.');
assert.equal(C.ERRORS.schedule, 'splice_schedule (0x04) is deprecated and is not decoded here.');
assert.equal(C.ERRORS.encrypted, 'encrypted_packet is set; this decoder does not decrypt sections.');
assert.equal(C.ERRORS.protocol, 'protocol_version is not 0; only version 0 is defined.');

// ---------- Catalog cases replay through dotted paths.
function pick(object, dotted){
  let current = object;
  for (const part of dotted.split('.')){
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}
const kinds = {};
let checked = 0;
for (const testCase of record.testCases){
  kinds[testCase.kind] = (kinds[testCase.kind] || 0) + 1;
  let message = null;
  let result = null;
  try { result = C.decode(testCase.input); } catch (error){ message = error.message; }
  if (testCase.expectedError !== undefined){
    assert.equal(message, testCase.expectedError, testCase.name);
    continue;
  }
  assert.equal(message, null, testCase.name + ' should decode: ' + message);
  for (const [dotted, expected] of Object.entries(testCase.expected)){
    assert.deepEqual(plain(pick(result, dotted)), plain(expected), `${testCase.name}: ${dotted}`);
    checked += 1;
  }
}
assert.deepEqual(kinds, { golden: 22, boundary: 8, validation: 22 }, 'case mix');
assert.equal(record.testCases.length, 52, 'every authored case ships');
assert.ok(checked >= 340, 'the cases replay many fields: ' + checked);
assert.equal(new Set(record.testCases.map((c) => c.name)).size, record.testCases.length, 'case names unique');

// The default the page loads with is the record's default input.
assert.deepEqual(plain(C.decode({})).headline, 'splice_insert');
assert.equal(C.decode({}).sub, 'Event 0x4800008f - out of network, splice time 21514.559089 s, break 60.293567 s');

// ---------- Counts the release ships.
assert.equal(catalog.tools.length, 3166, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2904, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Video').length, 81, 'Video count');

// ---------- Uniqueness.
const others = catalog.tools.filter((tool) => tool.slug !== slug);
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.ok(!others.some((tool) => tool.name.toLowerCase() === record.name.toLowerCase()), 'the name is new');
const aliases = new Set(others.flatMap((tool) => (tool.aliases || []).map((alias) => alias.toLowerCase())));
for (const alias of record.aliases) assert.ok(!aliases.has(alias.toLowerCase()), 'alias reused: ' + alias);
const tagSets = new Set(others.map((tool) => (tool.tags || []).slice().sort().join('|')));
assert.ok(!tagSets.has(record.tags.slice().sort().join('|')), 'the tag set is reused');
for (const tool of others){
  const blob = JSON.stringify({
    slug: tool.slug, name: tool.name, description: tool.description, method: tool.method,
    guidance: tool.guidance, tags: tool.tags, aliases: tool.aliases,
    sources: (tool.sources || []).map((s) => s.title)
  }).toLowerCase();
  assert.ok(!blob.includes('scte'), 'no other record mentions SCTE: ' + tool.slug);
  assert.ok(!blob.includes('splice_info') && !blob.includes('splice insert') && !blob.includes('time_signal'),
    'no other record decodes a splice command: ' + tool.slug);
  assert.ok(!blob.includes('pts_adjustment') && !blob.includes('segmentation descriptor') && !blob.includes('avail descriptor'),
    'no other record carries these field names: ' + tool.slug);
  assert.ok(!/(?<![a-z])(ad insertion|ad-insertion|cue tone)(?![a-z])/.test(blob), 'no ad-insertion concept exists: ' + tool.slug);
}
const pageSlugs = fs.readdirSync(path.join(root, 'frontend', 'tools'));
assert.equal(pageSlugs.filter((name) => /scte|splice-info/.test(name)).length, 1, 'one SCTE page directory');
assert.ok(!pageSlugs.includes('splice-info-decoder') && !pageSlugs.includes('scte35-decoder'), 'no near-duplicate page directory');
const mpegTs = others.find((tool) => tool.slug === 'mpeg-ts-packet-inspector');
assert.ok(mpegTs, 'the transport-stream inspector stays');
assert.ok(!/scte/i.test(mpegTs.description + mpegTs.method), 'the transport-stream inspector still names no splice section');
const conversions = JSON.parse(fs.readFileSync(path.join(root, 'data/generated-conversion-tools.json'), 'utf8'));
assert.ok(!/scte/i.test(JSON.stringify(conversions)), 'not a conversion redirect and no SCTE redirect exists');
const workbenches = JSON.parse(fs.readFileSync(path.join(root, 'data/formula-workbenches.json'), 'utf8'));
assert.ok(JSON.stringify(workbenches).indexOf(slug) === -1, 'not a formula workbench');
assert.ok(!/scte/i.test(JSON.stringify(workbenches)), 'no SCTE workbench exists');

// ---------- The record itself.
assert.equal(record.category, 'Video');
assert.equal(record.subcategory, 'Analysis & validation');
assert.equal(record.listed, true);
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.ok(record.method.length > 1500, 'the method is documented');
for (const term of ['ANSI/SCTE 35-1 2023r2', 'table_id 0xFC', 'section_length', 'pts_adjustment', '2^33',
  'splice_insert', 'time_signal', 'splice_null', 'bandwidth_reservation', 'private_command', 'splice_schedule',
  'encrypted_packet', 'segmentation_descriptor', 'time_descriptor', 'DTMF_descriptor', 'avail_descriptor',
  '0x04C11DB7', '0xFFFFFFFF', 'CUEI', '0xFF stuffing', 'browser']){
  assert.ok(record.method.indexOf(term) > -1, 'the method names ' + term);
}
assert.ok(record.description.length > 140 && record.description.length < 400, 'the description is a summary');
assert.ok(record.guidance && record.guidance.length > 20, 'the guidance is set');
assert.ok(record.sources.length >= 2, 'at least two sources');
for (const source of record.sources){
  assert.ok(/^https:\/\//.test(source.url), 'absolute https source: ' + source.url);
  assert.ok(source.title.length > 20, 'the source has a specific title');
}
assert.ok(record.sources.some((source) => source.url === 'https://account.scte.org/documents/8410/ANSI-SCTE_35-1_2023r2.pdf'), 'the splice standard is cited');
assert.ok(record.sources.some((source) => /SCTE 35-1/.test(source.title)), 'the citation names the standard');
assert.ok(!('testCaseCount' in record), 'testCaseCount belongs to tool-meta');
assert.equal(record.icon, '📡');
assert.ok(record.tags.includes('scte-35') && record.tags.includes('video') && record.tags.includes('mpeg-ts'));
assert.ok(record.aliases.includes('SCTE-35 Decoder') && record.aliases.includes('Splice Insert Decoder'));

// ---------- Page contract.
const markupIds = [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
assert.equal(new Set(markupIds).size, markupIds.length, 'no duplicate element ids');
const requestedIds = [
  ...html.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g),
  ...html.matchAll(/\$\(['"]([^'"]+)['"]\)/g)
].map((match) => match[1]);
assert.ok(requestedIds.length >= 12, 'the page looks up its controls');
for (const id of requestedIds) assert.ok(markupIds.includes(id), 'script looks up a missing element id: ' + id);
for (const field of ['sc-format', 'sc-input']){
  assert.ok(new RegExp(`<label[^>]*for="${field}"`).test(html), 'labelled control: ' + field);
  assert.ok(new RegExp(`id="${field}"`).test(html), 'present control: ' + field);
}
for (const option of ['value="hex" selected', 'value="base64"']){
  assert.ok(html.includes(option), 'format option: ' + option);
}
assert.ok(html.includes(`>${C.DEFAULTS.input}</textarea>`), 'the textarea opens on the core default');
assert.ok(/<textarea[^>]*id="sc-input"[^>]*spellcheck="false"/.test(html), 'the textarea is not spellchecked');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/role="alert"/.test(html), 'errors are announced');
assert.ok(/aria-live="polite" aria-atomic="true"/.test(html), 'the result panel is announced');
assert.ok(/\/assets\/style\.css/.test(html), 'shared stylesheet');
assert.ok(/\/assets\/theme-init\.js/.test(html) && /\/assets\/app\.js/.test(html), 'shared scripts');
assert.ok(/<main\b/.test(html) && /<h1>/.test(html), 'landmark and heading');
assert.ok(/focus-visible/.test(html), 'keyboard focus is visible');
assert.ok(/overflow-wrap:anywhere/.test(html), 'long values wrap instead of clipping');
assert.ok(/max-width:none/.test(html), 'the shared 720 px input cap is lifted');
assert.ok(/\[hidden\]\{display:none!important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/\.field select\{cursor:pointer;min-height:44px/.test(html), 'selects meet the touch target');
assert.ok(/\.field textarea\{min-height:104px/.test(html), 'the section textarea has room');
assert.ok(!/class="back"/.test(html), 'the shell injects the breadcrumb');
assert.ok(!/fetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|sendBeacon|new Function|eval\s*\(/.test(html),
  'no network, storage or dynamic evaluation');
assert.ok(!/https?:\/\//.test(html), 'no external URLs on the page');
assert.ok(!/[^\x00-\x7F]/.test(html), 'the page source stays ASCII');
assert.ok(/type="submit"/.test(html) && /type="button"/.test(html), 'buttons declare their type');
assert.ok(/<p class="note" id="method">/.test(html), 'the method note is on the page');
assert.ok(/<details class="chart"/.test(html) && /<summary>/.test(html), 'the reference is a native disclosure');
assert.ok(/<div class="cards" id="sc-ref">/.test(html), 'the reference container exists');
assert.ok(/C\.decode\(/.test(html), 'the page hands the input to the core');
assert.ok(/function renderReference\(\)/.test(html) && /renderReference\(\);/.test(html), 'the reference is rendered from the core data');
assert.ok(/function renderResult\(out\)/.test(html), 'results render from one function');
assert.ok(/els\.reset\.addEventListener\("click"/.test(html), 'reset restores the defaults');
assert.ok(/els\.input\.addEventListener\("input"/.test(html), 'typing recalculates');
assert.ok(/els\.form\.addEventListener\("submit"/.test(html), 'the form submits');
assert.ok(/els\.input\.focus\(\)/.test(html), 'reset returns focus to the input');
assert.ok(/var Scte35Core = \(function\(\)\{/.test(html), 'the core is a single closure');
assert.ok(/SEGMENTATION_TYPES: SEGMENTATION_TYPES/.test(core), 'the type table is exported');
assert.ok(!/NaN|Infinity/.test(core), 'the core never emits a non-finite literal');
assert.ok(/\.padStart\(3, "0"\)/.test(core), 'the tier is padded to three hex digits');

console.log('scte35 splice info decoder: ' + record.testCases.length + ' catalog cases (' + checked + ' fields), '
  + '8 standard samples + 2 CRCs + ' + catalog.tools.length + ' records, tables 6/5/48/18 ok');
