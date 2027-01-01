(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.intake', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { intake: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const MAX_KCAL = decimal.parse('999999');
  const MAX_AMOUNT = decimal.parse('999999');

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

  function localDateTime(date) {
    const value = date instanceof Date ? date : new Date();
    const offset = -value.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const hours = pad2(Math.floor(Math.abs(offset) / 60));
    const minutes = pad2(Math.abs(offset) % 60);
    return localDate(value) + 'T' + pad2(value.getHours()) + ':' + pad2(value.getMinutes()) + ':' + pad2(value.getSeconds()) + sign + hours + ':' + minutes;
  }

  function validDate(value) {
    const text = trim(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const parts = text.split('-').map(Number);
    const check = new Date(parts[0], parts[1] - 1, parts[2]);
    return check.getFullYear() === parts[0] && check.getMonth() === parts[1] - 1 && check.getDate() === parts[2];
  }

  function newId() {
    return 'meal-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function parseKcalInput(value) {
    const text = trim(value);
    if (!text) return { ok: true, value: null };
    let kcal;
    try {
      kcal = decimal.parse(text);
    } catch (_) {
      return { ok: false, error: '热量必须是非负数字（最多 3 位小数）' };
    }
    if (kcal < 0) return { ok: false, error: '热量不能为负数' };
    if (kcal > MAX_KCAL) return { ok: false, error: '热量不能超过 999999' };
    return { ok: true, value: kcal };
  }

  function formatKcal(kcal) {
    if (!Number.isSafeInteger(kcal)) return '未填';
    return decimal.format(kcal);
  }

  function per100Text(recipe) {
    if (!recipe || !Number.isSafeInteger(recipe.kcalPer100g)) return '未填 kcal';
    return decimal.format(recipe.kcalPer100g) + ' kcal/100g';
  }

  function mealsForRecipe(model, recipeId) {
    if (!model || !recipeId || !Array.isArray(model.meals)) return [];
    return model.meals.filter(function (meal) {
      return meal && meal.recipeId === recipeId && Number.isSafeInteger(meal.kcal) && meal.kcal >= 0;
    });
  }

  function averageForRecipe(model, recipeId) {
    const meals = mealsForRecipe(model, recipeId);
    if (!meals.length) return null;
    let sum = 0;
    meals.forEach(function (meal) { sum = decimal.add(sum, meal.kcal); });
    const average = decimal.div(sum, decimal.parse(String(meals.length)));
    return Math.round(average / decimal.SCALE) * decimal.SCALE;
  }

  const massUnits = new Map([['克',1], ['g',1], ['千克',1000], ['kg',1000], ['公斤',1000], ['斤',500], ['两',50]]);
  const estimates = new Map([['鸡蛋',50], ['番茄',150], ['西红柿',150], ['土豆',150], ['苹果',180], ['洋葱',150]]);

  function gramsPerUnit(model, name, unit) {
    const custom = model.prefs.unitWeights?.[JSON.stringify([name, unit])];
    if (massUnits.has(unit)) return massUnits.get(unit);
    if (custom > 0) return custom;
    if (['个','只','颗'].includes(unit)) return estimates.get(name) || null;
    return null;
  }

  function calculate(model, recipe, rows, totalGrams) {
    const byTotal = Number.isSafeInteger(totalGrams) && totalGrams > 0;
    if (!byTotal && (!rows.length || rows.some(row => !row.name || !Number.isSafeInteger(row.amount) || row.amount < 0))) return null;
    let grams = 0;
    if (byTotal) {
      grams = totalGrams;
    } else {
      for (const row of rows) {
        const factor = gramsPerUnit(model, row.name, row.unit);
        if (!row.amount) continue;
        if (!factor) return null;
        grams += row.amount * factor;
      }
    }
    if (!Number.isSafeInteger(recipe.kcalPer100g)) return null;
    const result = Math.round(grams * recipe.kcalPer100g / (100 * decimal.SCALE));
    return Number.isSafeInteger(result) && result <= MAX_KCAL ? result : null;
  }

  function estimate(model, recipe) {
    if (!recipe) return null;
    if (!recipe.portion) {
      const previous = averageForRecipe(model, recipe.id);
      if (previous !== null) return previous;
    }
    return calculate(model, recipe, [{name:'每份', unit:'克', amount:recipe.portion || 100 * decimal.SCALE}]);
  }

  function servingText(model, recipe) {
    const average = estimate(model, recipe);
    if (average === null) return '未填 kcal';
    return '约 ' + decimal.format(average) + ' kcal/份';
  }

  function personal(meal) {
    return meal.kcal == null ? null : Math.round(meal.kcal * (meal.share || 100) / 100);
  }

  function todayTotal(model, date) {
    const target = date || localDate(new Date());
    const list = model && Array.isArray(model.meals) ? model.meals : [];
    return list.reduce(function (total, meal) {
      if (meal && meal.date === target && Number.isSafeInteger(meal.kcal)) return decimal.add(total, personal(meal));
      return total;
    }, 0);
  }

  function history(model, includeMeals = false) {
    const list = model && Array.isArray(model.meals) ? model.meals : [];
    const byDate = new Map();
    list.forEach(function (meal) {
      if (!meal || !validDate(meal.date)) return;
      if (!byDate.has(meal.date)) byDate.set(meal.date, []);
      byDate.get(meal.date).push(meal);
    });
    return Array.from(byDate.keys()).sort(function (left, right) {
      return left < right ? 1 : left > right ? -1 : 0;
    }).map(function (date) {
      const items = byDate.get(date).sort((a,b) => String(a.cookedAt).localeCompare(String(b.cookedAt)));
      return {
        date: date,
        total: items.reduce(function (sum, meal) { return Number.isSafeInteger(meal.kcal) ? decimal.add(sum, personal(meal)) : sum; }, 0),
        ...(includeMeals ? {meals:items} : {}),
        count: items.length
      };
    });
  }

  function snapshotIngredients(list) {
    const result = [];
    const rows = Array.isArray(list) ? list : [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index] || {};
      const name = trim(row.name);
      const unit = trim(row.unit) || '克';
      if (!name) continue;
      let amount = row.amount;
      if (amount === null || amount === undefined || amount === '') amount = 0;
      if (!Number.isSafeInteger(amount)) {
        try { amount = decimal.parse(String(amount)); } catch (_) { amount = null; }
      }
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_AMOUNT) {
        return { ok: false, error: '“' + name + '”的用量必须是 0 到 999999 的有效数字（最多 3 位小数）' };
      }
      result.push({ name: name, unit: unit, amount: amount });
    }
    return { ok: true, value: result };
  }

  function editMeal(model, original, input) {
    const meal = model.meals.find(m => m.id === original.id);
    if (!meal || JSON.stringify(meal) !== JSON.stringify(original)) {
      return {ok:false,error:'这条记录已变动，请关闭后重新打开'};
    }
    const name = trim(input.dish);
    const {date,time} = input;
    if (!name || name.length > 120) return {ok:false,error:'请填写菜名'};
    if (!validDate(date) || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time)) return {ok:false,error:'请检查日期和时间'};
    const calories = parseKcalInput(input.kcal);
    if (!calories.ok) return calories;
    if (input.rows.some(r => !trim(r.name) || !trim(r.unit) || !trim(r.amount))) {
      return {ok:false,error:'请填写原料名称、用量和单位，或移除空行'};
    }
    const items = snapshotIngredients(input.rows);
    if (!items.ok) return items;
    if (name !== meal.recipeName) meal.recipeId = model.recipes.find(r => r.name === name)?.id || null;
    if (date !== meal.date || time !== meal.cookedAt.slice(11,16)) {
      meal.cookedAt = localDateTime(new Date(date + 'T' + time + ':00'));
    }
    Object.assign(meal,{recipeName:name,date,kcal:calories.value,ingredients:items.value});
    return {ok:true};
  }

  function deduct(model, logs) {
    const amounts = new Map();
    const warnings = new Set();
    for (const { recipeId, ingredients } of logs) {
      const recipe = model.recipes.find(item => item.id === recipeId);
      const credit = new Map((recipe.prepaid || []).map(row => [row.name,row]));
      delete recipe.prepaid;
      for (const { name, unit, amount } of ingredients) {
        if (!amount) continue;
        const stock = model.pantry.find(item => item.name === name);
        if (!stock || stock.staple || stock.amount === null) continue;
        let quantity = amount;
        if (stock.unit !== unit) {
          const from = gramsPerUnit(model, name, unit);
          const to = gramsPerUnit(model, name, stock.unit);
          if (!from || !to) { warnings.add(name + '单位无法换算，未扣减'); continue; }
          quantity = amount * from / to;
        }
        const paid = credit.get(name);
        if (paid && paid.unit === stock.unit) {
          const covered = Math.min(paid.amount,quantity);
          quantity -= covered;
          paid.amount -= covered;
        }
        amounts.set(stock, (amounts.get(stock) || 0) + quantity);
      }
    }
    for (const [stock, amount] of amounts) {
      const used = Math.round(amount);
      if (used > stock.amount) warnings.add(stock.name + '库存不足，已扣至零');
      stock.amount = Math.max(0, stock.amount - used);
    }
    return [...warnings];
  }

  function confirmDishes(model, input) {
    const source = input || {};
    const date = source.date || localDate(new Date());
    if (!validDate(date)) return { ok: false, code: 'INVALID_DATE', error: '日期无效' };
    const cookedAt = source.cookedAt || localDateTime(new Date());
    const dishes = Array.isArray(source.dishes) ? source.dishes : [];
    if (!dishes.length) return { ok: false, code: 'EMPTY', error: '做饭清单还是空的' };
    const seen = new Set();
    const logs = [];
    for (const dish of dishes) {
      const recipe = (model.recipes || []).find(function (item) { return item.id === (dish && dish.recipeId); });
      if (!recipe) return { ok: false, code: 'NOT_FOUND', error: '做饭清单里有菜品已被删除' };
      if (seen.has(recipe.id)) return { ok: false, code: 'DUPLICATE', error: '同一道菜只能确认一次' };
      seen.add(recipe.id);
      if (source.fromCart && !model.prefs.cart[recipe.id]) return { ok: false, error: '该菜品已经结算或已移除' };
      const rows = dish.ingredients ?? recipe.ingredients;
      if (!Array.isArray(rows) || rows.some(row => !row || !trim(row.name) ||
          (source.fromCart && (!trim(row.unit) || (row.amount !== null && !Number.isSafeInteger(row.amount)))))) {
        return { ok:false, code:'INGREDIENT_INVALID', error:'原材料名称、数量或单位无效' };
      }
      const ingredients = snapshotIngredients(rows.filter(item => item.amount != null));
      if (!ingredients.ok) return { ok: false, code: 'INGREDIENT_INVALID', error: ingredients.error };
      const kcal = source.fromCart ? calculate(model, recipe, rows, dish.grams) : dish.kcal;
      if (!(source.fromCart && kcal === null) && (!Number.isSafeInteger(kcal) || kcal < 0 || kcal > MAX_KCAL)) {
        return { ok: false, code: 'KCAL_REQUIRED', error: '无效热量' };
      }
      logs.push({
        id: newId(),
        recipeId: recipe.id,
        recipeName: recipe.name,
        date: date,
        cookedAt: cookedAt,
        kcal,
        ingredients: ingredients.value
      });
    }
    if (source.fromCart && seen.size !== Object.keys(model.prefs.cart).length) {
      return { ok:false, error:'做饭清单有变动，请重新核对' };
    }
    const warnings = source.fromCart ? deduct(model, logs) : [];
    model.meals = Array.isArray(model.meals) ? model.meals : [];
    logs.forEach(function (log) { model.meals.push(log); });
    if (model.prefs) {
      model.prefs.cart = {};
      model.prefs.cookDraft = {};
    }
    const total = logs.reduce(function (sum, log) { return decimal.add(sum, log.kcal ?? 0); }, 0);
    return { ok: true, logs, total, warnings };
  }

  return Object.freeze({
    owner: 'W7',
    ready: true,
    localDate: localDate,
    localDateTime: localDateTime,
    validDate: validDate,
    parseKcalInput: parseKcalInput,
    formatKcal: formatKcal,
    per100Text: per100Text,
    mealsForRecipe: mealsForRecipe,
    averageForRecipe: averageForRecipe,
    servingText: servingText,
    gramsPerUnit, estimate, calculate,
    isMassUnit: unit => massUnits.has(unit),
    personal, todayTotal: todayTotal,
    history: history, editMeal,
    confirmDishes: confirmDishes
  });
});
