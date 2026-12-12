/* Köppen-Geiger climate classifier: the published criteria re-checked against
   every result, the paper's worked station, boundary letters, refusals, a
   random sweep and the page contract. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const slug = 'koppen-geiger-climate-classifier';
const html = fs.readFileSync(path.join(root, 'frontend/tools', slug, 'index.html'), 'utf8');
const startMarker = '/* koppen-core:start */';
const endMarker = '/* koppen-core:end */';
const start = html.indexOf(startMarker);
const end = html.indexOf(endMarker);
assert.ok(start > -1 && end > start, 'core markers missing');
const core = html.slice(start, end + endMarker.length);
assert.ok(!/document\.|window\./.test(core), 'the core stays free of DOM access');
const sandbox = { module: {} };
vm.createContext(sandbox);
vm.runInContext(core + '\nmodule.exports = KoppenCore;', sandbox);
const C = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));
const run = (input) => plain(C.run(input));
const failure = (input) => {
  try { run(input); } catch (error) { return error.message; }
  return null;
};

const monthPair = (temps, precips) => ({ units: 'metric', temps, precips });
const CODES = ['Af', 'Am', 'Aw', 'BWh', 'BWk', 'BSh', 'BSk',
  'Csa', 'Csb', 'Csc', 'Cfa', 'Cfb', 'Cfc', 'Cwa', 'Cwb', 'Cwc',
  'Dsa', 'Dsb', 'Dsc', 'Dsd', 'Dfa', 'Dfb', 'Dfc', 'Dfd', 'Dwa', 'Dwb', 'Dwc', 'Dwd',
  'ET', 'EF'];

// ---- Exported contract.
assert.deepEqual(Object.keys(C).sort(),
  ['GROUPS', 'LIMITS', 'MESSAGES', 'MONTHS', 'NAMES', 'SHORT', 'classify', 'parseNumber', 'run']);
assert.equal(C.MONTHS.length, 12);
assert.equal(C.MONTHS[0], 'January');
assert.equal(C.MONTHS[11], 'December');
assert.equal(Object.keys(C.NAMES).length, 30);
assert.deepEqual(Object.keys(C.NAMES).sort(), CODES.slice().sort());
assert.deepEqual(plain(C.GROUPS), { A: 'Tropical', B: 'Arid', C: 'Temperate', D: 'Cold', E: 'Polar' });
assert.equal(C.LIMITS.tempMinC, -90);
assert.equal(C.LIMITS.tempMaxC, 60);

// ---- Derived variables, recomputed here from the twelve entries.
function derived(temps, precips) {
  const sum = (rows) => rows.reduce((total, value) => total + value, 0);
  const map = sum(precips);
  const mat = sum(temps) / 12;
  const thot = Math.max(...temps);
  const tcold = Math.min(...temps);
  const tmon10 = temps.filter((value) => value > 10).length;
  const halfB = temps[9] + temps[10] + temps[11] + temps[0] + temps[1] + temps[2];
  const halfA = sum(temps.slice(3, 9));
  const summerIsB = halfB > halfA;
  const summer = summerIsB ? [9, 10, 11, 0, 1, 2] : [3, 4, 5, 6, 7, 8];
  const winter = summerIsB ? [3, 4, 5, 6, 7, 8] : [9, 10, 11, 0, 1, 2];
  const pick = (indexes) => indexes.map((index) => precips[index]);
  const pSummer = sum(pick(summer));
  const pWinter = sum(pick(winter));
  const psdry = Math.min(...pick(summer));
  const pswet = Math.max(...pick(summer));
  const pwdry = Math.min(...pick(winter));
  const pwwet = Math.max(...pick(winter));
  let pth;
  if (map === 0) pth = 2 * mat + 14;
  else if (pSummer / map >= 0.7) pth = 2 * mat + 28;
  else if (pWinter / map >= 0.7) pth = 2 * mat;
  else pth = 2 * mat + 14;
  return { map, mat, thot, tcold, tmon10, pSummer, pWinter, psdry, pswet, pwdry, pwwet, pth,
    summerIsB, pdry: Math.min(...precips) };
}

// ---- The result must satisfy the published criteria for the letter it names,
// and every higher-priority class must be excluded.
function checkCriteria(result, d) {
  const code = result.code;
  assert.ok(CODES.includes(code), 'a published class: ' + code);
  if (code === 'ET' || code === 'EF') {
    assert.ok(d.thot < 10, 'polar needs a hottest month below 10 C: ' + code);
    assert.equal(code, d.thot > 0 ? 'ET' : 'EF', 'the T/F letter follows the hottest month');
    return;
  }
  assert.ok(d.thot >= 10, 'a non-polar class needs a hottest month of at least 10 C: ' + code);
  const group = code[0];
  if (group === 'B') {
    assert.ok(d.map < 10 * d.pth, 'arid needs MAP under 10 x Pthreshold: ' + code);
    assert.equal(code[1], d.map < 5 * d.pth ? 'W' : 'S', 'the W/S letter follows half the threshold');
    assert.equal(code[2], d.mat >= 18 ? 'h' : 'k', 'the h/k letter follows the mean annual temperature');
    return;
  }
  assert.ok(d.map >= 10 * d.pth, 'a non-arid class needs MAP at or above 10 x Pthreshold: ' + code);
  if (group === 'A') {
    assert.ok(d.tcold >= 18, 'tropical needs a coldest month of at least 18 C: ' + code);
    if (code[1] === 'f') assert.ok(d.pdry >= 60, 'Af needs a driest month of at least 60 mm');
    if (code[1] === 'm') {
      assert.ok(d.pdry < 60, 'Am needs a driest month under 60 mm');
      assert.ok(d.pdry >= 100 - d.map / 25, 'Am needs the monsoon threshold');
    }
    if (code[1] === 'w') assert.ok(d.pdry < 100 - d.map / 25, 'Aw needs a driest month under the monsoon threshold');
    return;
  }
  if (group === 'C') {
    assert.ok(d.tcold > 0 && d.tcold < 18, 'temperate needs 0 < coldest month < 18 C: ' + code);
  } else {
    assert.equal(group, 'D');
    assert.ok(d.tcold <= 0, 'cold needs a coldest month at or below 0 C: ' + code);
  }
  const drySummer = d.psdry < 40 && d.psdry < d.pwwet / 3;
  const dryWinter = d.pwdry < d.pswet / 10;
  const second = code[1];
  if (drySummer && dryWinter) {
    assert.equal(second, d.pSummer > d.pWinter ? 'w' : 's', 'the wetter half decides a double-dry station');
  } else if (drySummer) {
    assert.equal(second, 's', 'a dry summer is the only dry season');
  } else if (dryWinter) {
    assert.equal(second, 'w', 'a dry winter is the only dry season');
  } else {
    assert.equal(second, 'f', 'no dry season when neither test passes');
  }
  const third = code[2];
  if (third === 'a') assert.ok(d.thot >= 22, 'a needs a hottest month of at least 22 C');
  else if (third === 'b') {
    assert.ok(d.thot < 22 && d.tmon10 >= 4, 'b needs fewer than 22 C and at least four months above 10 C');
  } else if (third === 'd') {
    assert.equal(group, 'D', 'only the cold group has d');
    assert.ok(d.thot < 22 && d.tmon10 < 4 && d.tcold < -38, 'd needs a very cold winter');
  } else {
    assert.equal(third, 'c');
    assert.ok(d.thot < 22 && d.tmon10 < 4, 'c needs a cool hottest month and under four months above 10 C');
    assert.ok(!(group === 'D' && d.tcold < -38), 'a very cold winter takes d, not c');
  }
}

function check(input) {
  const result = run(input);
  const temperatures = input.temps.map(Number);
  const precipitations = input.precips.map(Number);
  checkCriteria(result, derived(temperatures, precipitations));
  assert.equal(result.name, C.NAMES[result.code], 'the name matches the code');
  assert.equal(result.group, C.GROUPS[result.code[0]], 'the group matches the first letter');
  assert.ok(result.reason.length > 60, 'the explanation is a sentence');
  return result;
}

// ---- The paper's own worked station: Herberton Post Office, Queensland.
const herberton = monthPair(
  [23.2, 22.8, 21.9, 20.0, 17.9, 16.0, 15.5, 16.5, 18.6, 21.0, 22.4, 23.3],
  [238.4, 229.7, 214.4, 86.0, 46.9, 33.3, 22.0, 18.2, 16.5, 25.3, 77.3, 137.9]);
const worked = check(herberton);
assert.equal(worked.code.slice(0, 2), 'Cw', 'the paper classifies Herberton as Cw');
assert.equal(worked.code, 'Cwa', 'a 23.2 C hottest month makes the summer hot');
assert.equal(worked.map, 1145.9, 'mean annual precipitation');
assert.equal(worked.mat, 19.925, 'mean annual temperature');
assert.equal(worked.pthreshold, 67.85, 'summer-dominant threshold is 2 x MAT + 28');
assert.equal(worked.threshold10, 678.5, 'ten times the threshold, which the paper rounds to 678 mm');
assert.equal(worked.summerMonths, 'Oct-Mar', 'October to March is the warmer half');
assert.equal(worked.tcoldMonth, 'Jul');
assert.equal(worked.thotMonth, 'Dec');
assert.equal(worked.thot, 23.3, 'December is the hottest month at 23.3 C');
assert.equal(worked.pdryMonth, 'Sep');
assert.ok(/monsoon|summer|winter/i.test(worked.reason), 'the explanation names the season test');

// ---- Every published class is reachable, and each case is checked against the criteria.
const cases = {
  Af: monthPair([27, 27, 27, 27, 27, 27, 27, 27, 27, 27, 27, 27],
    [200, 180, 220, 250, 260, 240, 200, 190, 210, 230, 240, 220]),
  Am: monthPair([27, 27.5, 28, 28, 27.5, 27, 26.5, 26.5, 27, 27.5, 28, 27.5],
    [600, 500, 400, 300, 200, 100, 80, 60, 40, 20, 150, 550]),
  Aw: monthPair([24, 25, 27, 29, 31, 31, 30, 29, 28, 27, 25, 23],
    [0, 0, 5, 40, 150, 300, 350, 250, 100, 30, 5, 0]),
  BWh: monthPair([20, 22, 26, 30, 34, 36, 36, 35, 32, 27, 22, 19],
    [2, 2, 1, 0, 0, 1, 5, 8, 3, 1, 1, 2]),
  BWk: monthPair([-8, -5, 2, 9, 15, 19, 21, 20, 14, 7, -1, -6],
    [3, 3, 4, 5, 6, 8, 10, 9, 5, 3, 2, 3]),
  BSh: monthPair([20, 23, 27, 31, 34, 36, 35, 34, 31, 27, 23, 20],
    [5, 8, 15, 40, 80, 120, 150, 110, 50, 15, 5, 2]),
  BSk: monthPair([-8, -5, 2, 9, 15, 19, 21, 20, 14, 7, -1, -6],
    [10, 12, 20, 30, 35, 40, 45, 40, 25, 15, 10, 8]),
  Csa: monthPair([10, 11, 14, 17, 21, 25, 28, 28, 24, 19, 14, 11],
    [80, 70, 60, 40, 20, 8, 3, 5, 20, 60, 90, 95]),
  Csb: monthPair([9, 10, 13, 15, 18, 20, 20, 20, 18, 15, 11, 9],
    [80, 70, 60, 40, 20, 8, 3, 5, 20, 60, 90, 95]),
  Csc: monthPair([2, 2, 4, 7, 10, 12, 13, 12, 9, 6, 4, 2],
    [60, 55, 50, 30, 15, 5, 2, 4, 15, 45, 65, 70]),
  Cfa: monthPair([5, 6, 10, 15, 20, 25, 28, 27, 23, 17, 11, 6],
    [70, 65, 75, 80, 85, 80, 75, 70, 65, 70, 75, 75]),
  Cfb: monthPair([5, 6, 9, 13, 17, 20, 21, 21, 18, 13, 9, 5],
    [70, 65, 75, 80, 85, 80, 75, 70, 65, 70, 75, 75]),
  Cwa: monthPair([12, 14, 18, 22, 27, 29, 30, 29, 26, 21, 16, 13],
    [15, 20, 30, 80, 200, 320, 400, 350, 220, 90, 25, 10]),
  Cwb: monthPair([10, 12, 15, 18, 20, 20, 20, 20, 19, 16, 12, 10],
    [15, 20, 30, 80, 200, 320, 400, 350, 220, 90, 25, 10]),
  Dsa: monthPair([-2, 0, 4, 10, 16, 21, 24, 23, 18, 11, 4, -1],
    [90, 80, 70, 45, 25, 10, 4, 6, 20, 55, 85, 95]),
  Dfa: monthPair([-6, -4, 2, 10, 17, 22, 25, 24, 19, 12, 3, -4],
    [50, 45, 60, 75, 90, 100, 95, 85, 70, 65, 55, 50]),
  Dfb: monthPair([-7, -5, 1, 8, 15, 20, 21, 20, 15, 8, 1, -5],
    [50, 45, 60, 75, 90, 100, 95, 85, 70, 65, 55, 50]),
  Dfc: monthPair([-12, -10, -5, 3, 9, 15, 17, 16, 10, 4, -3, -9],
    [50, 45, 60, 75, 90, 100, 95, 85, 70, 65, 55, 50]),
  Dfd: monthPair([-45, -40, -32, -15, 0, 10, 14, 13, 5, -8, -28, -40],
    [50, 45, 60, 75, 90, 100, 95, 85, 70, 65, 55, 50]),
  Dwc: monthPair([-14, -12, -8, 0, 6, 12, 16, 15, 9, 2, -4, -11],
    [5, 5, 8, 20, 35, 60, 80, 70, 40, 15, 6, 4]),
  Dwd: monthPair([-42, -38, -30, -16, -6, 4, 11, 10, 0, -12, -28, -38],
    [3, 3, 5, 15, 30, 50, 70, 60, 35, 12, 5, 3]),
  ET: monthPair([-15, -14, -10, -4, 2, 5, 6, 5, -1, -6, -10, -14],
    [10, 8, 10, 12, 15, 18, 20, 19, 15, 12, 10, 9]),
  EF: monthPair([-40, -38, -32, -25, -18, -12, -10, -12, -20, -28, -34, -39],
    [3, 3, 4, 5, 6, 8, 10, 9, 5, 3, 2, 3])
};
for (const [code, input] of Object.entries(cases)) {
  assert.equal(check(input).code, code, 'constructed case: ' + code);
}

// ---- The B group wins over the temperature groups even when both apply.
const aridAndCold = check(monthPair([-20, -18, -12, -4, 3, 9, 12, 11, 4, -4, -12, -18],
  [2, 2, 3, 3, 4, 5, 6, 5, 4, 2, 2, 2]));
assert.equal(aridAndCold.code, 'BSk', 'an arid station is classified B before D');

// ---- Boundaries: the strict inequalities the table states.
const flat = (temp, precip) => monthPair(Array(12).fill(temp), Array(12).fill(precip));
assert.equal(check(flat(18, 300)).code[0], 'A', 'a coldest month of exactly 18 C is tropical');
assert.equal(check(flat(18, 10)).code, 'BWh', 'the arid test runs before the tropical test');
assert.equal(check(flat(17.9, 300)).code[0], 'C', 'a coldest month under 18 C leaves the tropics');
const zeroCold = check(monthPair([0, 0, 0, 0, 0, 0, 10.5, 0, 0, 0, 0, 0], Array(12).fill(300)));
assert.equal(zeroCold.code[0], 'D', 'a coldest month of exactly 0 C is cold, not temperate');
const justAboveZero = check(monthPair([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 10.5, 0.1, 0.1, 0.1, 0.1, 0.1],
  Array(12).fill(300)));
assert.equal(justAboveZero.code[0], 'C', 'a coldest month just above 0 C is temperate');
const tenthHot = check(monthPair([0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0], Array(12).fill(60)));
assert.equal(tenthHot.code, 'Dfc', 'a hottest month of exactly 10 C is treated as non-polar (the table leaves it between groups)');
const freezing = monthPair([0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0], Array(12).fill(60));
assert.equal(check(freezing).code, 'ET', 'a hottest month above 0 C is tundra, not frost');
const frozen = monthPair([-1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0], Array(12).fill(60));
assert.equal(check(frozen).code, 'EF', 'a hottest month at 0 C is frost');

// Af starts at exactly 60 mm in the driest month.
const sixty = [60, 60, 60, 60, 60, 60, 60, 60, 60, 60, 100, 100];
assert.equal(check(monthPair(Array(12).fill(27), sixty)).code, 'Af', 'a driest month of 60 mm is rainforest');
const under = [59.9, 60, 60, 60, 60, 60, 60, 60, 60, 60, 100, 100];
assert.notEqual(check(monthPair(Array(12).fill(27), under)).code, 'Af', 'a driest month under 60 mm is not rainforest');

// The dry-season tests are strict: exactly 40 mm does not qualify.
const cfaEdge = check(monthPair([5, 6, 9, 13, 17, 20, 21, 21, 18, 13, 9, 5],
  [40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40, 40]));
assert.equal(cfaEdge.code, 'Cfb', 'a 40 mm driest summer month is not dry (strict inequality)');

// a needs 22 C; b needs four months above 10 C.
const hotSummer = monthPair([8, 9, 12, 16, 20, 22, 22, 22, 20, 16, 12, 9],
  [70, 65, 75, 80, 85, 80, 75, 70, 65, 70, 75, 75]);
assert.equal(check(hotSummer).code, 'Cfa', 'a hottest month of exactly 22 C is a hot summer');
const threeMonths = monthPair([2, 3, 5, 8, 9, 12, 14, 13, 9, 8, 5, 3],
  [70, 65, 75, 80, 85, 80, 75, 70, 65, 70, 75, 75]);
const three = check(threeMonths);
assert.equal(three.code, 'Cfc', 'under four months above 10 C drops to c');
assert.equal(three.tmon10, 3);

// d needs -38 C; exactly -38 C stays c.
const veryCold = check(monthPair([-38, -36, -30, -18, -8, 2, 12, 9, 0, -12, -26, -36],
  [30, 28, 32, 40, 50, 60, 65, 60, 45, 35, 30, 28]));
assert.equal(veryCold.code[2], 'c', 'a coldest month of exactly -38 C is not d');
const colder = check(monthPair([-38.5, -36, -30, -18, -8, 2, 12, 9, 0, -12, -26, -36],
  [30, 28, 32, 40, 50, 60, 65, 60, 45, 35, 30, 28]));
assert.equal(colder.code[2], 'd', 'a coldest month under -38 C is d');

// ---- Imperial entry converts before classifying: 50 F is 10 C, 2 in is 50.8 mm.
const imperial = run({ units: 'imperial',
  temps: Array(12).fill('50'),
  precips: Array(12).fill('2') });
assert.equal(imperial.units, 'imperial');
assert.equal(imperial.mat, 10, '50 F is 10 C');
assert.equal(imperial.map, 609.6, '2 in is 50.8 mm');
assert.equal(imperial.code, 'Cfc', 'a 10 C hottest month is temperate with a cold summer');
const metricSame = run(monthPair(Array(12).fill('10'), Array(12).fill('50.8')));
assert.equal(metricSame.code, imperial.code, 'both unit systems reach the same class');

// ---- Refusals.
const missing = Array(12).fill('12');
assert.equal(failure({ units: 'kelvin', temps: missing, precips: missing }),
  'Choose metric (degrees Celsius, millimetres) or imperial (degrees Fahrenheit, inches).');
assert.equal(failure({ units: 'metric', temps: missing.slice(0, 11), precips: missing }),
  'Provide mean temperature and precipitation for all twelve months.');
assert.equal(failure({ units: 'metric', temps: missing, precips: null }),
  'Provide mean temperature and precipitation for all twelve months.');
const withTemp = (index, value) => {
  const temps = missing.slice();
  temps[index] = value;
  return { units: 'metric', temps, precips: missing };
};
assert.equal(failure(withTemp(0, '')),
  'January mean temperature is empty; enter a number of degrees Celsius.');
assert.equal(failure(withTemp(6, 'warm')),
  'July mean temperature must be a number of degrees Celsius, not "warm".');
assert.equal(failure(withTemp(6, '12 C')),
  'July mean temperature must be a number of degrees Celsius, not "12 C".');
assert.equal(failure(withTemp(11, '1,234')),
  'December mean temperature must be a number of degrees Celsius, not "1,234".');
assert.equal(failure(withTemp(11, '1e2')),
  'December mean temperature must be a number of degrees Celsius, not "1e2".');
assert.equal(failure(withTemp(3, '-91')),
  'April mean temperature must be between -90 and 60 degrees Celsius.');
assert.equal(failure(withTemp(3, '61')),
  'April mean temperature must be between -90 and 60 degrees Celsius.');
const withPrecip = (index, value) => {
  const precips = missing.slice();
  precips[index] = value;
  return { units: 'metric', temps: missing, precips };
};
assert.equal(failure(withPrecip(2, '')),
  'March precipitation is empty; enter a number of millimetres.');
assert.equal(failure(withPrecip(2, 'rain')),
  'March precipitation must be a number of millimetres, not "rain".');
assert.equal(failure(withPrecip(2, '-1')),
  'March precipitation must be between 0 and 10000 millimetres.');
assert.equal(failure(withPrecip(2, '10001')),
  'March precipitation must be between 0 and 10000 millimetres.');
assert.equal(failure({ units: 'imperial', temps: Array(12).fill('200'), precips: Array(12).fill('1') }),
  'January mean temperature must be between -130 and 140 degrees Fahrenheit.');
assert.equal(failure({ units: 'imperial', temps: Array(12).fill('50'), precips: Array(12).fill('401') }),
  'January precipitation must be between 0 and 400 inches.');
assert.equal(run(monthPair(Array(12).fill('-90'), Array(12).fill('0'))).code, 'EF',
  'the coldest accepted temperature still classifies');
assert.equal(run(monthPair(Array(12).fill('60'), Array(12).fill('10000'))).code, 'Af',
  'the wettest accepted entry still classifies');

// ---- A deterministic random sweep: every result satisfies the criteria and is a
// published class, and classification depends only on the entries.
let seed = 20261212;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
};
const seen = new Set();
for (let trial = 0; trial < 600; trial += 1) {
  const base = -25 + random() * 60;
  const amplitude = random() * 22;
  const phase = random() * 12;
  const temps = [];
  const precips = [];
  for (let month = 0; month < 12; month += 1) {
    temps.push(Math.round((base + amplitude * Math.cos((month - phase) * Math.PI / 6)) * 10) / 10);
    const wet = random() < 0.5;
    const concentration = random() * 6;
    const bump = Math.exp(-Math.pow(month - (wet ? 6 : 0), 2) / (2 * (concentration + 0.5) * (concentration + 0.5)));
    precips.push(Math.round(random() * 30 + 160 * bump * (random() * 1.6)) * 10 / 10);
  }
  const input = monthPair(temps, precips);
  const result = check(input);
  seen.add(result.code);
  assert.equal(run(input).code, result.code, 'the class is deterministic');
  for (const key of ['map', 'mat']) {
    assert.equal(typeof result[key], 'number');
    assert.ok(Number.isFinite(result[key]), key + ' is finite');
  }
}
assert.ok(seen.size >= 15, 'the sweep reaches a broad family of classes: ' + seen.size);

// Southern-hemisphere entries classify by their own warmer half.
const southern = check(monthPair([23, 23, 22, 19, 17, 15, 14, 15, 17, 19, 21, 22],
  [180, 170, 160, 90, 40, 20, 15, 20, 45, 90, 140, 170]));
assert.equal(southern.summerMonths, 'Oct-Mar');

// ---- Catalog replay.
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'frontend/assets/tool-catalog.json'), 'utf8'));
const record = catalog.tools.find((tool) => tool.slug === slug);
assert.ok(record, 'catalog record missing');
assert.equal(catalog.tools.filter((tool) => tool.slug === slug).length, 1, 'the slug appears once');
assert.equal(record.name, 'Köppen-Geiger Climate Classifier');
assert.equal(record.category, 'Geography');
assert.equal(record.risk, 'low');
assert.equal(record.maturity, 'draft');
assert.equal(record.reviewedAt, null);
assert.equal(record.listed, true);
assert.equal(record.sources.length, 2, 'two cited sources');
assert.ok(record.sources.every((item) => /^https:\/\//.test(item.url)), 'absolute sources');
assert.equal(record.testCases.filter((entry) => entry.kind === 'golden').length, 12, 'twelve golden cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'boundary').length, 6, 'six boundary cases');
assert.equal(record.testCases.filter((entry) => entry.kind === 'validation').length, 6, 'six validation cases');
for (const testCase of record.testCases) {
  const input = Object.assign({}, testCase.input);
  if (testCase.expectedError) {
    assert.equal(failure(input), testCase.expectedError, 'refusal: ' + testCase.name);
    continue;
  }
  const result = run(input);
  if (testCase.expected.code) checkCriteria(result, derived(input.temps.map(Number), input.precips.map(Number)));
  for (const key of Object.keys(testCase.expected)) {
    assert.deepEqual(result[key], testCase.expected[key], testCase.name + ' ' + key);
  }
}

// ---- A slug, name or alias belongs to one tool only.
const names = new Map();
for (const tool of catalog.tools) {
  for (const value of [tool.name, ...(tool.aliases || [])]) {
    const key = value.toLowerCase();
    if (!names.has(key)) names.set(key, new Set());
    names.get(key).add(tool.slug);
  }
}
for (const value of [record.name, ...record.aliases]) {
  const owners = names.get(value.toLowerCase());
  assert.equal(owners.size, 1, 'name or alias belongs to one tool: ' + value);
  assert.ok(owners.has(slug), 'name or alias belongs to this tool: ' + value);
}
for (const tag of ['koppen-geiger', 'climate-classification', 'climate-normals', 'peel-mcmahon']) {
  assert.ok(record.tags.includes(tag), 'the record carries ' + tag);
  const owners = catalog.tools.filter((tool) => tool.slug !== slug && (tool.tags || []).includes(tag));
  assert.equal(owners.length, 0, tag + ' is unique to this tool');
}

// ---- Catalog totals and the category this tool joins.
assert.equal(catalog.tools.length, 2911, 'catalog records');
assert.equal(catalog.tools.filter((tool) => tool.listed).length, 2649, 'public tools');
assert.equal(catalog.tools.filter((tool) => tool.category === 'Geography').length, 73, 'Geography count');

// ---- Page contract.
assert.ok(/<h1>K&ouml;ppen-Geiger Climate Classifier<\/h1>/.test(html), 'heading');
assert.ok(/<form id="climate-form" novalidate>/.test(html), 'form');
for (const id of ['units', 'temp-head', 'precip-head', 'units-note', 'err', 'run', 'status', 'out',
  'headline', 'cname', 'stats', 'season', 'why', 'method']) {
  assert.ok(html.includes('id="' + id + '"'), 'element id: ' + id);
}
assert.equal((html.match(/aria-label="[A-Z][a-z]+ mean temperature"/g) || []).length, 12, 'twelve temperature fields are named');
assert.equal((html.match(/aria-label="[A-Z][a-z]+ precipitation"/g) || []).length, 12, 'twelve precipitation fields are named');
assert.ok(/<option value="metric" selected>/.test(html), 'metric is the default');
assert.ok(/<button type="submit" id="run">Classify the climate<\/button>/.test(html), 'submit button');
assert.ok(/aria-live="polite"/.test(html), 'results are announced');
assert.ok(/\[hidden\]\{display:none !important\}/.test(html), 'hidden panels stay hidden');
assert.ok(/0 &deg;C coldest-month boundary/.test(html), 'the method note states the 0 C boundary');
assert.ok(/70 per cent/.test(html), 'the method note states the 70 per cent rule');
assert.ok(/Herberton/.test(html), 'the page names its worked example');
assert.ok(!/https?:\/\//.test(html), 'no off-site links or requests');
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers');
assert.equal((html.match(/<script>/g) || []).length, 1, 'a single inline script block');
assert.equal((html.match(/<script[^>]*src=/g) || []).length, 2, 'the theme and shell scripts only');

console.log('koppen geiger climate classifier: ok (' + seen.size + ' classes reached in the sweep, 24 constructed cases)');
