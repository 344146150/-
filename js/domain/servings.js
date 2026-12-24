(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.servings', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { servings: api });
  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.write('<script src="js/views/serving-sheet.js"><\/script><script src="js/views/history.js"><\/script>');
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const MAX_AMOUNT = decimal.parse('999999');
  const HUNDRED = decimal.parse('100');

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

  function validDate(value) {
    const text = trim(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const parts = text.split('-').map(Number);
    const check = new Date(parts[0], parts[1] - 1, parts[2]);
    return check.getFullYear() === parts[0] && check.getMonth() === parts[1] - 1 && check.getDate() === parts[2];
  }

  function newId() {
    return 'sv-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function findBatch(model, batchId) {
    if (!model || !Array.isArray(model.batches)) return null;
    return model.batches.find(function (batch) { return batch.id === batchId; }) || null;
  }

  function parseHumanNumber(value, label, max) {
    const text = trim(value);
    if (!text) return { ok: true, value: null };
    let parsed;
    try {
      parsed = decimal.parse(text);
    } catch (_) {
      return { ok: false, code: 'INVALID_NUMBER', error: label + '必须是有效数字（最多 3 位小数）' };
    }
    if (parsed < 0) return { ok: false, code: 'NEGATIVE', error: label + '不能为负数' };
    if (parsed > max) return { ok: false, code: 'TOO_LARGE', error: label + '数值过大' };
    return { ok: true, value: parsed };
  }

  function resolveScaled(input, textKey, scaledKey, label, max) {
    if (Object.prototype.hasOwnProperty.call(input, textKey) && input[textKey] !== undefined) {
      return parseHumanNumber(input[textKey], label, max);
    }
    const value = input[scaledKey];
    if (value === null || value === undefined || value === '') return { ok: true, value: null };
    if (Number.isSafeInteger(value)) {
      if (value < 0) return { ok: false, code: 'NEGATIVE', error: label + '不能为负数' };
      if (value > max) return { ok: false, code: 'TOO_LARGE', error: label + '数值过大' };
      return { ok: true, value: value };
    }
    return parseHumanNumber(value, label, max);
  }

  function kcalFromWeight(weight, kcalPer100g) {
    if (!Number.isSafeInteger(weight) || weight < 0) throw new TypeError('weight must be a non-negative thousandths integer');
    if (!Number.isSafeInteger(kcalPer100g) || kcalPer100g < 0) throw new TypeError('kcalPer100g must be a non-negative thousandths integer');
    return decimal.div(decimal.mul(weight, kcalPer100g), HUNDRED);
  }

  function validateInput(model, input) {
    const source = input || {};
    const batchId = trim(source.batchId) || null;
    let batch = null;
    let recipeName = trim(source.recipeName);
    let density = null;
    if (batchId) {
      batch = findBatch(model, batchId);
      if (!batch) return { ok: false, code: 'BATCH_NOT_FOUND', error: '做饭批次不存在' };
      recipeName = trim(batch.recipeName) || recipeName;
      if (Number.isSafeInteger(batch.kcalPer100g) && batch.kcalPer100g >= 0) density = batch.kcalPer100g;
    }
    if (!recipeName) return { ok: false, code: 'RECIPE_REQUIRED', error: '缺少来源菜名' };

    let date;
    if (source.date === undefined || source.date === null || trim(source.date) === '') date = localDate(new Date());
    else {
      if (!validDate(source.date)) return { ok: false, code: 'INVALID_DATE', error: '请选择有效的食用日期' };
      date = trim(source.date);
    }

    const weightResult = resolveScaled(source, 'weightText', 'weight', '食用重量', MAX_AMOUNT);
    if (!weightResult.ok) return weightResult;
    const kcalResult = resolveScaled(source, 'kcalText', 'kcal', '总热量', MAX_AMOUNT);
    if (!kcalResult.ok) return kcalResult;
    const weight = weightResult.value;
    const manualKcal = kcalResult.value;
    const requestedSource = trim(source.source);
    let kcal = null;
    let sourceType = 'unfilled';

    if (requestedSource === 'unfilled' || source.confirmUnfilled === true || source.saveAsUnfilled === true) {
      kcal = null;
      sourceType = 'unfilled';
    } else if (requestedSource === 'manual') {
      if (manualKcal === null) return { ok: false, code: 'KCAL_REQUIRED', error: '请填写总热量，或保存为未填' };
      kcal = manualKcal;
      sourceType = 'manual';
    } else if (requestedSource === 'weight') {
      if (weight === null) return { ok: false, code: 'WEIGHT_REQUIRED', error: '请填写食用重量' };
      if (density === null) {
        return {
          ok: false,
          code: 'NO_DENSITY',
          error: '这道菜未填热量密度，无法按重量换算；请改填总热量，或保存为未填'
        };
      }
      kcal = kcalFromWeight(weight, density);
      sourceType = 'weight';
    } else {
      if (weight !== null && manualKcal !== null) {
        return { ok: false, code: 'BOTH_PROVIDED', error: '重量和总热量只能填写一项（二选一）' };
      }
      if (weight !== null) {
        if (density === null) {
          return {
            ok: false,
            code: 'NO_DENSITY',
            error: '这道菜未填热量密度，无法按重量换算；请改填总热量，或保存为未填'
          };
        }
        kcal = kcalFromWeight(weight, density);
        sourceType = 'weight';
      } else if (manualKcal !== null) {
        kcal = manualKcal;
        sourceType = 'manual';
      } else {
        kcal = null;
        sourceType = 'unfilled';
      }
    }

    return {
      ok: true,
      value: {
        id: newId(),
        batchId: batch ? batch.id : null,
        recipeName: recipeName,
        date: date,
        weight: weight,
        kcal: kcal,
        source: sourceType
      }
    };
  }

  function add(model, input) {
    const result = validateInput(model, input);
    if (!result.ok) return result;
    if (!Array.isArray(model.servings)) model.servings = [];
    model.servings.push(result.value);
    return { ok: true, serving: result.value };
  }

  function remove(model, servingId) {
    if (!model || !Array.isArray(model.servings)) return { ok: false, code: 'NOT_FOUND', error: '食用记录不存在' };
    const index = model.servings.findIndex(function (item) { return item.id === servingId; });
    if (index < 0) return { ok: false, code: 'NOT_FOUND', error: '食用记录不存在' };
    const serving = model.servings.splice(index, 1)[0];
    return { ok: true, serving: serving };
  }

  function servingsOn(model, date) {
    const list = model && Array.isArray(model.servings) ? model.servings : [];
    return list.filter(function (item) { return item.date === date; });
  }

  function sumKcal(servings) {
    return (servings || []).reduce(function (total, item) {
      if (Number.isSafeInteger(item.kcal)) return decimal.add(total, item.kcal);
      return total;
    }, 0);
  }

  function knownKcal(model, date) {
    return sumKcal(servingsOn(model, date));
  }

  function unfilledCount(model, date) {
    return servingsOn(model, date).filter(function (item) {
      return item.kcal === null || item.kcal === undefined;
    }).length;
  }

  function history(model) {
    const list = model && Array.isArray(model.servings) ? model.servings : [];
    const byDate = new Map();
    list.forEach(function (item) {
      if (!byDate.has(item.date)) byDate.set(item.date, []);
      byDate.get(item.date).push(item);
    });
    return Array.from(byDate.keys()).sort(function (left, right) {
      return left < right ? 1 : left > right ? -1 : 0;
    }).map(function (date) {
      const items = byDate.get(date);
      return {
        date: date,
        servings: items.slice(),
        knownKcal: sumKcal(items),
        unfilledCount: items.filter(function (item) { return item.kcal === null || item.kcal === undefined; }).length
      };
    });
  }

  function sourceLabel(serving) {
    if (!serving) return '未填';
    if (serving.source === 'weight') return '重量换算';
    if (serving.source === 'manual') return '手动总热量';
    return '未填';
  }

  function formatKcal(kcalScaled) {
    if (!Number.isSafeInteger(kcalScaled)) return '未填';
    return decimal.format(kcalScaled);
  }

  function weightText(weightScaled) {
    if (!Number.isSafeInteger(weightScaled)) return '';
    return decimal.format(weightScaled) + ' 克';
  }

  return Object.freeze({
    owner: 'W3',
    ready: true,
    kcalFromWeight: kcalFromWeight,
    validateInput: validateInput,
    add: add,
    remove: remove,
    servingsOn: servingsOn,
    knownKcal: knownKcal,
    unfilledCount: unfilledCount,
    history: history,
    sourceLabel: sourceLabel,
    formatKcal: formatKcal,
    weightText: weightText,
    localDate: localDate,
    validDate: validDate
  });
});
