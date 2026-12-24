(function (root, factory) {
  'use strict';
  const api = factory();
  root.HCF = root.HCF || {};
  root.HCF.decimal = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SCALE = 1000;
  const MAX = Number.MAX_SAFE_INTEGER;
  const MIN = Number.MIN_SAFE_INTEGER;
  const MAX_BIG = BigInt(MAX);
  const MIN_BIG = BigInt(MIN);
  const SCALE_BIG = BigInt(SCALE);

  function assertScaled(value, label) {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError((label || 'value') + ' must be a safe integer in thousandths');
    }
    return value;
  }

  function fromBig(value) {
    if (value > MAX_BIG || value < MIN_BIG) {
      throw new RangeError('decimal result exceeds safe integer range');
    }
    return Number(value);
  }

  function roundDivide(numerator, denominator) {
    const negative = numerator < 0n;
    const absolute = negative ? -numerator : numerator;
    const rounded = (absolute * 2n + denominator) / (denominator * 2n);
    return negative ? -rounded : rounded;
  }

  function parse(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input)) throw new TypeError('decimal must be finite');
      input = String(input);
    }
    if (typeof input !== 'string') throw new TypeError('decimal must be a string or finite number');
    const text = input.trim();
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(text)) {
      throw new TypeError('invalid decimal: ' + text);
    }
    const negative = text.charAt(0) === '-';
    const unsigned = negative ? text.slice(1) : text;
    const parts = unsigned.split('.');
    const fraction = ((parts[1] || '') + '000').slice(0, 3);
    const value = BigInt(parts[0]) * SCALE_BIG + BigInt(fraction);
    return fromBig(negative ? -value : value);
  }

  function format(value) {
    assertScaled(value);
    if (value === 0) return '0';
    const negative = value < 0;
    const absolute = Math.abs(value);
    const whole = Math.floor(absolute / SCALE);
    const fraction = String(absolute % SCALE).padStart(3, '0').replace(/0+$/, '');
    return (negative ? '-' : '') + whole + (fraction ? '.' + fraction : '');
  }

  function add(left, right) {
    assertScaled(left, 'left');
    assertScaled(right, 'right');
    return fromBig(BigInt(left) + BigInt(right));
  }

  function sub(left, right) {
    assertScaled(left, 'left');
    assertScaled(right, 'right');
    return fromBig(BigInt(left) - BigInt(right));
  }

  function mul(left, right) {
    assertScaled(left, 'left');
    assertScaled(right, 'right');
    return fromBig(roundDivide(BigInt(left) * BigInt(right), SCALE_BIG));
  }

  function div(left, right) {
    assertScaled(left, 'left');
    assertScaled(right, 'right');
    if (right === 0) throw new RangeError('division by zero');
    return fromBig(roundDivide(BigInt(left) * SCALE_BIG, BigInt(right)));
  }

  function compare(left, right) {
    assertScaled(left, 'left');
    assertScaled(right, 'right');
    return left === right ? 0 : left < right ? -1 : 1;
  }

  return Object.freeze({ SCALE: SCALE, parse: parse, format: format, add: add, sub: sub, mul: mul, div: div, compare: compare });
});
