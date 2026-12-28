(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.pantry', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { pantry: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const CATEGORIES = Object.freeze(['肉','菜','调料','水果','零食']);
  function categoryFor({name,category}) {
    if (CATEGORIES.includes(category)) return category;
    if (/鸭腿|火腿|鸭肉|琵琶腿|牛筋|蛏子/.test(name)) return '肉';
    if (/盐|糖粉|白糖|冰糖|红糖|酱|醋|油|生抽|老抽|料酒|鸡精|胡椒|八角|花椒|味精|淀粉/.test(name)) return '调料';
    if (/饼干|蛋糕|薯片|巧克力|坚果|果冻|糖果|瓜子|肉干|雪糕/.test(name)) return '零食';
    if (/苹果|香蕉|桃|梨|西瓜|草莓|葡萄|柑|橙|橘|芒果|蓝莓|荔枝|龙眼|柚|火龙果|菠萝|榴莲|哈密瓜|樱桃|车厘子/.test(name)) return '水果';
    if (/肉|牛排|猪|羊|鸡|鸭|鹅|排骨|里脊|鱼|虾|蟹|贝|蛋|香肠/.test(name)) return '肉';
    return '菜';
  }

  const DEFAULT_UNIT = '克';
  const PRESET_UNITS = ['克', '份', '根', '只', '个', '毫升', '包'];
  const MAX_AMOUNT = decimal.parse('999999');

  function normalizeName(value) {
    return String(value == null ? '' : value).trim();
  }

  function normalizeUnit(value) {
    return String(value == null ? '' : value).trim();
  }

  function parseAmount(input, required) {
    const text = String(input == null ? '' : input).trim();
    if (!text) {
      return required ? { ok: false, error: '请填写数量' } : { ok: true, value: null };
    }
    let value;
    try {
      value = decimal.parse(text);
    } catch (_) {
      return { ok: false, error: '数量必须是有效数字（最多 3 位小数）' };
    }
    if (value < 0) return { ok: false, error: '数量不能为负数' };
    if (value > MAX_AMOUNT) return { ok: false, error: '数量不能超过 999999' };
    return { ok: true, value: value };
  }

  function itemsWithName(model, name, excludeId) {
    const target = normalizeName(name);
    return (model.pantry || []).filter(function (item) {
      return item.id !== excludeId && item.name === target;
    });
  }

  function usedByRecipes(model, name, unit) {
    const targetName = normalizeName(name);
    const targetUnit = normalizeUnit(unit);
    return (model.recipes || []).filter(function (recipe) {
      return (recipe.ingredients || []).some(function (item) {
        return item.name === targetName && (!item.amount || item.unit === targetUnit);
      });
    });
  }

  function validateInput(model, input, editingId) {
    const source = input || {};
    const name = normalizeName(source.name);
    const rawUnit = source.unit;
    const unit = rawUnit === undefined || rawUnit === null ? DEFAULT_UNIT : normalizeUnit(rawUnit);
    const staple = Boolean(source.staple);
    if (!name) return { ok: false, code: 'NAME_REQUIRED', error: '请填写食材名称' };
    if (!unit) return { ok: false, code: 'UNIT_REQUIRED', error: '请填写单位' };
    const amountResult = parseAmount(source.amountText !== undefined ? source.amountText : source.amount, !staple);
    if (!amountResult.ok) return { ok: false, code: 'AMOUNT_INVALID', error: amountResult.error };

    const sameName = itemsWithName(model, name, editingId);
    const existing = editingId ? (model.pantry || []).find(function (item) { return item.id === editingId; }) : null;
    const conflict = sameName.find(function (item) { return item.unit !== unit; })
      || (model.recipes || []).map(function (recipe) {
        return (recipe.ingredients || []).find(function (item) {
          const sameOldIdentity = existing && item.name === existing.name && item.unit === existing.unit;
          return !sameOldIdentity && item.name === name && item.amount > 0 && item.unit !== unit;
        });
      }).find(Boolean);
    if (conflict) {
      return {
        ok: false,
        code: 'UNIT_CONFLICT',
        error: '单位冲突：“' + name + '”已使用“' + conflict.unit + '”，同名食材只保留一条'
      };
    }
    const duplicate = sameName.find(function (item) { return item.unit === unit; });
    if (duplicate) {
      return { ok: false, code: 'DUPLICATE', error: '已有同名同单位食材，请点击原卡片修改' };
    }
    return {
      ok: true,
      value: { name, unit, amount: amountResult.value, staple, category: categoryFor({name,category:source.category || existing?.category}) }
    };
  }

  function renameReferences(model, oldName, oldUnit, newName, newUnit) {
    let count = 0;
    (model.recipes || []).forEach(function (recipe) {
      (recipe.ingredients || []).forEach(function (item) {
        if (item.name === oldName && (!item.amount || item.unit === oldUnit)) {
          item.name = newName;
          item.unit = newUnit;
          count += 1;
        }
      });
    });
    return count;
  }

  function upsert(model, input, editingId) {
    const result = validateInput(model, input, editingId);
    if (!result.ok) return result;
    const value = result.value;
    if (editingId) {
      const existing = (model.pantry || []).find(function (item) { return item.id === editingId; });
      if (!existing) return { ok: false, code: 'NOT_FOUND', error: '食材不存在' };
      const oldName = existing.name;
      const oldUnit = existing.unit;
      const used = usedByRecipes(model, oldName, oldUnit);
      const identityChanged = oldName !== value.name || oldUnit !== value.unit;
      existing.name = value.name;
      existing.unit = value.unit;
      existing.amount = value.amount;
      existing.staple = value.staple;
      existing.category = value.category;
      let updatedRecipes = 0;
      if (identityChanged) updatedRecipes = renameReferences(model, oldName, oldUnit, value.name, value.unit);
      return {
        ok: true,
        item: existing,
        previous: { name: oldName, unit: oldUnit },
        used: used,
        identityChanged: identityChanged,
        updatedRecipes: updatedRecipes
      };
    }
    const item = {
      id: 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
      name: value.name,
      unit: value.unit,
      amount: value.amount,
      category: value.category,
      staple: value.staple
    };
    model.pantry.push(item);
    return { ok: true, item: item, used: [], identityChanged: false, updatedRecipes: 0 };
  }

  function remove(model, id) {
    const index = (model.pantry || []).findIndex(function (item) { return item.id === id; });
    if (index < 0) return { ok: false, code: 'NOT_FOUND', error: '食材不存在' };
    const item = model.pantry[index];
    const used = usedByRecipes(model, item.name, item.unit);
    model.pantry.splice(index, 1);
    return { ok: true, item: item, used: used };
  }

  function listUnits(model) {
    const units = PRESET_UNITS.slice();
    (model && Array.isArray(model.pantry) ? model.pantry : []).forEach(function (item) {
      if (item.unit && units.indexOf(item.unit) < 0) units.push(item.unit);
    });
    return units;
  }

  function listNames(model) {
    const names = [];
    (model && Array.isArray(model.pantry) ? model.pantry : []).forEach(function (item) {
      if (item.name && names.indexOf(item.name) < 0) names.push(item.name);
    });
    return names;
  }

  return Object.freeze({
    owner: 'W1',
    ready: true,
    CATEGORIES, categoryFor,
    DEFAULT_UNIT: DEFAULT_UNIT,
    PRESET_UNITS: Object.freeze(PRESET_UNITS.slice()),
    normalizeName: normalizeName,
    normalizeUnit: normalizeUnit,
    parseAmount: parseAmount,
    validateInput: validateInput,
    upsert: upsert,
    remove: remove,
    usedByRecipes: usedByRecipes,
    renameReferences: renameReferences,
    listUnits: listUnits,
    listNames: listNames
  });
});
