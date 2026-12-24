(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.shopping', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { shopping: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const MAX_AMOUNT = decimal.parse('999999');
  const DEFAULT_UNIT = '克';

  function trim(value) {
    return String(value == null ? '' : value).trim();
  }

  function newId() {
    return 'sh-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function itemKey(name, unit) {
    return trim(name) + '\u0000' + trim(unit);
  }

  function shoppingList(model) {
    return model && Array.isArray(model.shopping) ? model.shopping : [];
  }

  function recipeList(model) {
    return model && Array.isArray(model.recipes) ? model.recipes : [];
  }

  function pantryList(model) {
    return model && Array.isArray(model.pantry) ? model.pantry : [];
  }

  function findPantryExact(model, name, unit) {
    const targetName = trim(name);
    const targetUnit = trim(unit);
    return pantryList(model).find(function (item) {
      return trim(item.name) === targetName && trim(item.unit) === targetUnit;
    }) || null;
  }

  function findPantrySameName(model, name) {
    const targetName = trim(name);
    return pantryList(model).find(function (item) { return trim(item.name) === targetName; }) || null;
  }

  function findItem(model, itemId) {
    const id = trim(itemId);
    return shoppingList(model).find(function (item) { return item.id === id; }) || null;
  }

  function copyItem(item) {
    return {
      id: item.id,
      name: item.name,
      unit: item.unit,
      amount: item.amount,
      sources: Array.isArray(item.sources) ? item.sources.slice() : [],
      checked: Boolean(item.checked),
      manual: Boolean(item.manual),
      invalid: Boolean(item.invalid),
      invalidReason: item.invalidReason == null ? null : String(item.invalidReason)
    };
  }

  function parseAmount(value) {
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value)) return { ok: false, code: 'AMOUNT_INVALID', error: '数量必须是有效数字（最多 3 位小数）' };
      if (value < 0) return { ok: false, code: 'NEGATIVE', error: '数量不能为负数' };
      if (value > MAX_AMOUNT) return { ok: false, code: 'TOO_LARGE', error: '数量过大' };
      return { ok: true, value: value };
    }
    const text = trim(value);
    if (!text) return { ok: false, code: 'AMOUNT_REQUIRED', error: '请填写数量' };
    let parsed;
    try {
      parsed = decimal.parse(text);
    } catch (_) {
      return { ok: false, code: 'AMOUNT_INVALID', error: '数量必须是有效数字（最多 3 位小数）' };
    }
    if (parsed < 0) return { ok: false, code: 'NEGATIVE', error: '数量不能为负数' };
    if (parsed > MAX_AMOUNT) return { ok: false, code: 'TOO_LARGE', error: '数量过大' };
    return { ok: true, value: parsed };
  }

  function resolveInputAmount(input) {
    const source = input || {};
    if (Object.prototype.hasOwnProperty.call(source, 'amountText') && source.amountText !== undefined) {
      return parseAmount(source.amountText);
    }
    return parseAmount(source.amount);
  }

  function aggregateRecipes(model, recipeIds) {
    if (!Array.isArray(recipeIds) || !recipeIds.length) {
      return { ok: false, code: 'RECIPE_REQUIRED', error: '请至少选择一道菜谱' };
    }
    const seenIds = new Set();
    const requirements = new Map();
    const recipes = [];
    for (const rawId of recipeIds) {
      const id = trim(rawId);
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      const recipe = recipeList(model).find(function (item) { return item.id === id; }) || null;
      if (!recipe) return { ok: false, code: 'RECIPE_NOT_FOUND', error: '菜谱不存在：' + id };
      recipes.push(recipe);
      const recipeName = trim(recipe.name) || '未命名菜品';
      const draft = model.prefs?.cookDraft?.[id];
      const ingredients = draft?.customRows ? draft.ingredients : (recipe.ingredients || []);
      for (const raw of ingredients) {
        const name = trim(raw && raw.name);
        const unit = trim(raw && raw.unit);
        if (!name || !unit) continue;
        const amount = raw.amount ?? 0;
        if (draft?.customRows && raw.amount === 0) continue;
        if (!Number.isSafeInteger(amount) || amount < 0) {
          return { ok: false, code: 'INVALID_INGREDIENT', error: '菜谱原料数量无效：' + recipeName };
        }
        const key = itemKey(name, unit);
        if (!requirements.has(key)) {
          requirements.set(key, { name: name, unit: unit, demand: 0, sources: [] });
        }
        const entry = requirements.get(key);
        entry.demand = decimal.add(entry.demand, amount);
        if (entry.sources.indexOf(recipeName) < 0) entry.sources.push(recipeName);
      }
    }
    if (!recipes.length) return { ok: false, code: 'RECIPE_REQUIRED', error: '请至少选择一道菜谱' };
    const list = Array.from(requirements.values());
    if (!list.length) return { ok: false, code: 'NO_INGREDIENTS', error: '所选菜谱没有可汇总的原料' };
    return { ok: true, requirements: list, recipes: recipes };
  }

  function buildGaps(model, requirements) {
    const gaps = [];
    const exempted = [];
    for (const requirement of requirements) {
      // A name-only recipe has no purchasing quantity until the cook enters it.
      if (!requirement.demand) {
        const stock = findPantrySameName(model, requirement.name);
        if (!stock?.staple && !stock?.amount) gaps.push({...requirement, unit:stock?.unit || requirement.unit, amount:0});
        continue;
      }
      const exact = findPantryExact(model, requirement.name, requirement.unit);
      if (exact && exact.staple) {
        exempted.push({ name: requirement.name, unit: requirement.unit, demand: requirement.demand, sources: requirement.sources.slice() });
        continue;
      }
      const stock = exact && Number.isSafeInteger(exact.amount) && exact.amount > 0 ? exact.amount : 0;
      const gap = decimal.sub(requirement.demand, stock);
      if (gap <= 0) continue;
      const sameName = exact ? null : findPantrySameName(model, requirement.name);
      gaps.push({
        name: requirement.name,
        unit: requirement.unit,
        amount: gap,
        demand: requirement.demand,
        sources: requirement.sources.slice(),
        unitMismatch: Boolean(sameName),
        pantryUnit: sameName ? trim(sameName.unit) : null
      });
    }
    return { gaps: gaps, exempted: exempted };
  }

  function decorateItem(model, item) {
    const result = copyItem(item);
    result.unitMismatch = false;
    result.pantryUnit = null;
    if (!item.manual) {
      const exact = findPantryExact(model, item.name, item.unit);
      if (!exact) {
        const sameName = findPantrySameName(model, item.name);
        if (sameName) {
          result.unitMismatch = true;
          result.pantryUnit = trim(sameName.unit);
        }
      }
    }
    return result;
  }

  function decorate(model) {
    return shoppingList(model).map(function (item) { return decorateItem(model, item); });
  }

  function generate(model, recipeIds) {
    if (!model || typeof model !== 'object') return { ok: false, code: 'INVALID_MODEL', error: '数据模型无效' };
    if (!Array.isArray(model.shopping)) model.shopping = [];
    const aggregated = aggregateRecipes(model, recipeIds);
    if (!aggregated.ok) return aggregated;
    const built = buildGaps(model, aggregated.requirements);
    const gaps = built.gaps;

    const existing = model.shopping;
    const manualItems = existing.filter(function (item) { return Boolean(item.manual); });
    const oldInvalid = existing.filter(function (item) { return !item.manual && item.invalid; });
    const oldActiveGenerated = existing.filter(function (item) { return !item.manual && !item.invalid; });
    const manualByKey = new Map();
    manualItems.forEach(function (item) {
      const key = itemKey(item.name, item.unit);
      if (!manualByKey.has(key)) manualByKey.set(key, item);
    });
    const activeByKey = new Map();
    oldActiveGenerated.forEach(function (item) {
      const key = itemKey(item.name, item.unit);
      if (!activeByKey.has(key)) activeByKey.set(key, []);
      activeByKey.get(key).push(item);
    });

    const handledIds = new Set();
    const nextGenerated = [];
    const newlyInvalidItems = [];
    const added = [];
    const retained = [];
    const invalidated = [];
    const manualConflicts = [];
    const unitMismatches = [];

    function invalidateOld(item, reason, kind) {
      if (handledIds.has(item.id)) return;
      handledIds.add(item.id);
      item.invalid = true;
      item.invalidReason = reason;
      newlyInvalidItems.push(item);
      invalidated.push({
        id: item.id,
        name: item.name,
        unit: item.unit,
        amount: item.amount,
        sources: Array.isArray(item.sources) ? item.sources.slice() : [],
        reason: reason,
        kind: kind
      });
    }

    gaps.forEach(function (gap) {
      if (gap.unitMismatch) {
        unitMismatches.push({
          name: gap.name,
          unit: gap.unit,
          pantryUnit: gap.pantryUnit,
          amount: gap.amount,
          sources: gap.sources.slice()
        });
      }
      const key = itemKey(gap.name, gap.unit);
      if (manualByKey.has(key)) {
        const manual = manualByKey.get(key);
        manualConflicts.push({
          name: gap.name,
          unit: gap.unit,
          manualId: manual.id,
          amount: gap.amount,
          sources: gap.sources.slice()
        });
        const olds = activeByKey.get(key) || [];
        olds.forEach(function (old) { invalidateOld(old, '已保留手动项', 'manual_conflict'); });
        activeByKey.delete(key);
        return;
      }
      const candidates = activeByKey.get(key) || [];
      const unchangedIndex = candidates.findIndex(function (old) { return old.amount === gap.amount; });
      if (unchangedIndex >= 0) {
        const item = candidates.splice(unchangedIndex, 1)[0];
        handledIds.add(item.id);
        item.sources = gap.sources.slice();
        item.invalid = false;
        item.invalidReason = null;
        nextGenerated.push(item);
        retained.push(copyItem(item));
        return;
      }
      const olds = candidates.splice(0, candidates.length);
      olds.forEach(function (old) {
        invalidateOld(
          old,
          '数量变化：原 ' + decimal.format(old.amount) + ' ' + old.unit + ' → 现 ' + decimal.format(gap.amount) + ' ' + gap.unit,
          'amount_changed'
        );
      });
      const created = {
        id: newId(),
        name: gap.name,
        unit: gap.unit,
        amount: gap.amount,
        sources: gap.sources.slice(),
        checked: false,
        manual: false,
        invalid: false,
        invalidReason: null
      };
      nextGenerated.push(created);
      added.push(copyItem(created));
    });

    oldActiveGenerated.forEach(function (item) {
      if (handledIds.has(item.id)) return;
      invalidateOld(item, '本次生成已不再需要', 'removed');
    });

    model.shopping = nextGenerated.concat(manualItems, oldInvalid.concat(newlyInvalidItems));

    return {
      ok: true,
      items: model.shopping.map(copyItem),
      generated: nextGenerated.map(copyItem),
      added: added,
      retained: retained,
      invalidated: invalidated,
      manualConflicts: manualConflicts,
      unitMismatches: unitMismatches,
      exempted: built.exempted,
      addedCount: added.length,
      retainedCount: retained.length,
      invalidatedCount: invalidated.length,
      manualConflictCount: manualConflicts.length
    };
  }

  function addManual(model, input) {
    if (!model || typeof model !== 'object') return { ok: false, code: 'INVALID_MODEL', error: '数据模型无效' };
    if (!Array.isArray(model.shopping)) model.shopping = [];
    const source = input || {};
    const name = trim(source.name);
    if (!name) return { ok: false, code: 'NAME_REQUIRED', error: '请填写购物项名称' };
    const unit = trim(source.unit) || DEFAULT_UNIT;
    const amountResult = resolveInputAmount(source);
    if (!amountResult.ok) return amountResult;
    const key = itemKey(name, unit);
    const duplicate = model.shopping.find(function (item) {
      return !item.invalid && itemKey(item.name, item.unit) === key;
    });
    if (duplicate) {
      return { ok: false, code: 'DUPLICATE', error: '清单中已有同名同单位条目，可直接修改数量' };
    }
    const item = {
      id: newId(),
      name: name,
      unit: unit,
      amount: amountResult.value,
      sources: [],
      checked: false,
      manual: true,
      invalid: false,
      invalidReason: null
    };
    model.shopping.push(item);
    return { ok: true, item: copyItem(item) };
  }

  function updateAmount(model, itemId, value) {
    const item = findItem(model, itemId);
    if (!item) return { ok: false, code: 'NOT_FOUND', error: '购物项不存在' };
    if (item.invalid) return { ok: false, code: 'ITEM_INVALID', error: '失效项不能修改数量' };
    const amountResult = parseAmount(value);
    if (!amountResult.ok) return amountResult;
    item.amount = amountResult.value;
    return { ok: true, item: copyItem(item) };
  }

  function setChecked(model, itemId, checked) {
    const item = findItem(model, itemId);
    if (!item) return { ok: false, code: 'NOT_FOUND', error: '购物项不存在' };
    if (item.invalid) return { ok: false, code: 'ITEM_INVALID', error: '失效项不能勾选' };
    item.checked = Boolean(checked);
    return { ok: true, item: copyItem(item) };
  }

  function toggleChecked(model, itemId) {
    const item = findItem(model, itemId);
    if (!item) return { ok: false, code: 'NOT_FOUND', error: '购物项不存在' };
    return setChecked(model, itemId, !item.checked);
  }

  function removeItem(model, itemId) {
    if (!model || !Array.isArray(model.shopping)) return { ok: false, code: 'NOT_FOUND', error: '购物项不存在' };
    const index = model.shopping.findIndex(function (item) { return item.id === itemId; });
    if (index < 0) return { ok: false, code: 'NOT_FOUND', error: '购物项不存在' };
    const removed = model.shopping.splice(index, 1)[0];
    return { ok: true, item: copyItem(removed) };
  }

  function clearInvalid(model) {
    if (!model || !Array.isArray(model.shopping)) return { ok: true, removed: 0 };
    const before = model.shopping.length;
    model.shopping = model.shopping.filter(function (item) { return !item.invalid; });
    return { ok: true, removed: before - model.shopping.length };
  }

  function summary(model) {
    const list = shoppingList(model);
    const active = list.filter(function (item) { return !item.invalid; });
    const checked = active.filter(function (item) { return Boolean(item.checked); }).length;
    return {
      total: list.length,
      active: active.length,
      generated: active.filter(function (item) { return !item.manual; }).length,
      manual: active.filter(function (item) { return Boolean(item.manual); }).length,
      checked: checked,
      unchecked: active.length - checked,
      invalid: list.filter(function (item) { return Boolean(item.invalid); }).length
    };
  }

  return Object.freeze({
    owner: 'W4',
    ready: true,
    generate: generate,
    aggregateRecipes: aggregateRecipes,
    buildGaps: buildGaps,
    decorate: decorate,
    decorateItem: decorateItem,
    addManual: addManual,
    updateAmount: updateAmount,
    setChecked: setChecked,
    toggleChecked: toggleChecked,
    removeItem: removeItem,
    clearInvalid: clearInvalid,
    summary: summary,
    findItem: findItem
  });
});
