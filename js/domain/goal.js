(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.goal', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { goal: api });
  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.write('<script src="js/views/me-goal.js"><\/script><script src="js/views/today.js"><\/script>');
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  function trim(value) {
    return String(value == null ? '' : value).trim();
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function localDate(date) {
    const value = date instanceof Date ? date : new Date();
    return value.getFullYear() + '-' + pad2(value.getMonth() + 1) + '-' + pad2(value.getDate());
  }

  function parseIntegerKcal(value) {
    const text = trim(value);
    if (!text) return { ok: false, code: 'GOAL_REQUIRED', error: '请填写每日目标（非负整数千卡）' };
    if (!/^\d+$/.test(text)) return { ok: false, code: 'GOAL_INVALID', error: '每日目标必须是非负整数千卡' };
    const number = Number(text);
    if (!Number.isSafeInteger(number)) return { ok: false, code: 'GOAL_INVALID', error: '每日目标必须是安全的非负整数千卡' };
    let scaled;
    try {
      scaled = decimal.parse(String(number));
    } catch (_) {
      return { ok: false, code: 'GOAL_INVALID', error: '每日目标数值过大' };
    }
    return { ok: true, value: scaled };
  }

  function getGoal(model) {
    const source = model && model.goal && typeof model.goal === 'object' ? model.goal : {};
    return {
      enabled: Boolean(source.enabled),
      kcal: Number.isSafeInteger(source.kcal) && source.kcal >= 0 ? source.kcal : null
    };
  }

  function validateInput(model, input) {
    const source = input || {};
    const enabled = Boolean(source.enabled);
    const existing = getGoal(model);
    if (!enabled) {
      let kcal = existing.kcal;
      if (source.kcalText !== undefined && source.kcalText !== null && trim(source.kcalText) !== '') {
        const parsed = parseIntegerKcal(source.kcalText);
        if (parsed.ok) kcal = parsed.value;
      }
      return { ok: true, value: { enabled: false, kcal: kcal } };
    }
    let parsed;
    if (source.kcalText !== undefined) {
      parsed = parseIntegerKcal(source.kcalText);
    } else if (source.kcalScaled !== undefined) {
      if (!Number.isSafeInteger(source.kcalScaled) || source.kcalScaled < 0) {
        parsed = { ok: false, code: 'GOAL_INVALID', error: '每日目标必须是非负整数千卡' };
      } else {
        parsed = { ok: true, value: source.kcalScaled };
      }
    } else {
      parsed = parseIntegerKcal(source.kcal);
    }
    if (!parsed.ok) return parsed;
    return { ok: true, value: { enabled: true, kcal: parsed.value } };
  }

  function setGoal(model, input) {
    const result = validateInput(model, input);
    if (!result.ok) return result;
    if (!model.goal || typeof model.goal !== 'object') model.goal = { enabled: false, kcal: null };
    model.goal.enabled = result.value.enabled;
    model.goal.kcal = result.value.kcal;
    return { ok: true, goal: getGoal(model) };
  }

  function evaluate(model, date, knownKcal, today) {
    const current = today || localDate(new Date());
    const goal = getGoal(model);
    if (date !== current || !goal.enabled || !Number.isSafeInteger(goal.kcal)) {
      return { applies: false, enabled: false, target: null, remaining: null, excess: null };
    }
    const known = Number.isSafeInteger(knownKcal) && knownKcal > 0 ? knownKcal : 0;
    if (decimal.compare(known, goal.kcal) > 0) {
      return {
        applies: true,
        enabled: true,
        target: goal.kcal,
        remaining: null,
        excess: decimal.sub(known, goal.kcal)
      };
    }
    return {
      applies: true,
      enabled: true,
      target: goal.kcal,
      remaining: decimal.sub(goal.kcal, known),
      excess: null
    };
  }

  return Object.freeze({
    owner: 'W3',
    ready: true,
    getGoal: getGoal,
    validateInput: validateInput,
    setGoal: setGoal,
    evaluate: evaluate,
    parseIntegerKcal: parseIntegerKcal,
    localDate: localDate
  });
});
