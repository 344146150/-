const test = require('node:test');
const assert = require('node:assert/strict');
const decimal = require('../js/core/decimal.js');

test('parse and format use exact thousandths', () => {
  assert.equal(decimal.parse('0'), 0);
  assert.equal(decimal.parse('12'), 12000);
  assert.equal(decimal.parse('0.001'), 1);
  assert.equal(decimal.parse('1.234'), 1234);
  assert.equal(decimal.parse(' 2.5 '), 2500);
  assert.equal(decimal.parse(0.1), 100);
  assert.equal(decimal.format(0), '0');
  assert.equal(decimal.format(1000), '1');
  assert.equal(decimal.format(1200), '1.2');
  assert.equal(decimal.format(1234), '1.234');
  assert.equal(decimal.format(-1500), '-1.5');
});

test('parse rejects invalid and unsafe values', () => {
  for (const value of ['', '1.', '.5', '1.0001', '1e3', 'abc', '1,000', 'NaN', Infinity, -Infinity, NaN]) {
    assert.throws(() => decimal.parse(value));
  }
  assert.throws(() => decimal.parse({}));
  assert.throws(() => decimal.add(1.5, 1000));
  assert.throws(() => decimal.format('1'));
});

test('addition avoids binary floating point accumulation', () => {
  const sum = decimal.add(decimal.parse('0.1'), decimal.parse('0.2'));
  assert.equal(sum, 300);
  assert.equal(decimal.format(sum), '0.3');
  assert.equal(decimal.format(decimal.add(sum, decimal.parse('0.7'))), '1');
});

test('sub, mul and div keep fixed-point precision', () => {
  assert.equal(decimal.format(decimal.sub(decimal.parse('5'), decimal.parse('2.25'))), '2.75');
  assert.equal(decimal.format(decimal.mul(decimal.parse('200'), decimal.parse('150'))), '30000');
  assert.equal(decimal.format(decimal.div(decimal.mul(decimal.parse('200'), decimal.parse('150')), decimal.parse('100'))), '300');
  assert.equal(decimal.format(decimal.div(decimal.parse('1'), decimal.parse('3'))), '0.333');
  assert.equal(decimal.format(decimal.div(decimal.parse('2'), decimal.parse('3'))), '0.667');
  assert.equal(decimal.format(decimal.mul(decimal.parse('0.001'), decimal.parse('0.5'))), '0.001');
});

test('compare reports ordering and invalid operations throw', () => {
  assert.equal(decimal.compare(decimal.parse('1.2'), decimal.parse('1.2')), 0);
  assert.equal(decimal.compare(decimal.parse('1.2'), decimal.parse('1.3')), -1);
  assert.equal(decimal.compare(decimal.parse('1.3'), decimal.parse('1.2')), 1);
  assert.throws(() => decimal.div(decimal.parse('1'), 0));
});
