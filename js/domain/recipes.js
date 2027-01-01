(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.recipes', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { recipes: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const MAX_AMOUNT = decimal.parse('999999');
  const MAX_KCAL = decimal.parse('999999');
  const ART_BY_CATEGORY = { hot: 'stirfry', mixed:'mixed', soup: 'soup', staple: 'rice', light: 'salad', sweet: 'dessert', fruit: 'fruit', takeout: 'takeout', canteen: 'canteen' };
  const COMMON_UNITS = Object.freeze(['克', '千克', '斤', '两', '份', '支', '个', '只', '颗', '勺', '毫升', '根', '片', '包', '碗', '杯']);

  function trim(value) {
    return String(value == null ? '' : value).trim();
  }

  function parseKcal(value) {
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

  function parseRating(value) {
    if (value === null || value === undefined || value === '') return { ok: true, value: null };
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0 || number > 5) {
      return { ok: false, error: '评分必须是 0 到 5 之间的半星分值' };
    }
    if (Math.abs(number * 2 - Math.round(number * 2)) > 1e-9) {
      return { ok: false, error: '评分必须是 0.5 的倍数（0、0.5、1……5）' };
    }
    return { ok: true, value: Math.round(number * 2) / 2 };
  }

  function parseIngredientRows(rawRows, options) {
    const opts = options || {};
    const rows = Array.isArray(rawRows) ? rawRows : [];
    const ingredients = [];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index] || {};
      const label = '第 ' + (index + 1) + ' 行';
      const name = trim(row.name);
      const unit = trim(row.unit);
      const amountRaw = row.amountText !== undefined
        ? row.amountText
        : (Number.isSafeInteger(row.amount) ? decimal.format(row.amount) : row.amount);
      const amountText = trim(amountRaw);
      if (!name && !amountText && opts.allowEmptyRows) continue;
      if (!name) return { ok: false, code: 'INGREDIENT_NAME_REQUIRED', error: label + '请填写原料名称' };
      if (row.amount === undefined && row.amountText === undefined && !unit) {
        if (ingredients.some(item => item.name === name)) return { ok: false, code: 'INGREDIENT_DUPLICATE', error: label + '原材料重复' };
        ingredients.push({ name, unit: name === '鸡蛋' ? '个' : '克', amount: 0 });
        continue;
      }
      if (!amountText) {
        if (!opts.allowMissingAmount) return { ok: false, code: 'INGREDIENT_AMOUNT_REQUIRED', error: label + '请填写用量' };
        const fallbackUnit = unit || (name === '鸡蛋' ? '个' : '克');
        if (ingredients.some(item => item.name === name && item.unit === fallbackUnit)) {
          return { ok: false, code: 'INGREDIENT_DUPLICATE', error: label + '与前面的原料重复，请合并用量' };
        }
        ingredients.push({ name: name, unit: fallbackUnit, amount: 0 });
        continue;
      }
      if (!unit) return { ok: false, code: 'INGREDIENT_UNIT_REQUIRED', error: label + '请填写单位' };
      let amount;
      if (Number.isSafeInteger(row.amount) && row.amountText === undefined) amount = row.amount;
      else {
        try {
          amount = decimal.parse(amountText);
        } catch (_) {
          return { ok: false, code: 'INGREDIENT_AMOUNT_INVALID', error: label + '用量必须是有效数字（最多 3 位小数）' };
        }
      }
      if (amount <= 0) return { ok: false, code: 'INGREDIENT_AMOUNT_INVALID', error: label + '用量必须大于 0' };
      if (amount > MAX_AMOUNT) return { ok: false, code: 'INGREDIENT_AMOUNT_INVALID', error: label + '用量不能超过 999999' };
      if (ingredients.some(function (item) { return item.name === name && item.unit === unit; })) {
        return { ok: false, code: 'INGREDIENT_DUPLICATE', error: label + '与前面的原料重复，请合并用量' };
      }
      ingredients.push({ name: name, unit: unit, amount: amount });
    }
    if (!ingredients.length && !opts.allowEmpty) {
      return { ok: false, code: 'INGREDIENTS_REQUIRED', error: '请至少添加一行原料' };
    }
    return { ok: true, value: ingredients };
  }

  function parseSteps(rawSteps) {
    const list = Array.isArray(rawSteps) ? rawSteps : [];
    const steps = [];
    for (let index = 0; index < list.length; index += 1) {
      const text = trim(list[index]);
      if (!text) continue;
      if (text.length > 300) return { ok: false, code: 'STEP_INVALID', error: '第 ' + (steps.length + 1) + ' 步不能超过 300 字' };
      steps.push(text);
    }
    if (steps.length > 60) return { ok: false, code: 'STEP_INVALID', error: '做菜步骤最多 60 步' };
    return { ok: true, value: steps };
  }

  function parsePortion(text) {
    if (!trim(text)) return null;
    try {
      const amount = decimal.parse(trim(text));
      if (amount > 0 && amount <= MAX_AMOUNT) return amount;
    } catch (_) {}
    return false;
  }

  function validateInput(input) {
    const source = input || {};
    const name = trim(source.name);
    if (!name) return { ok: false, code: 'NAME_REQUIRED', error: '请填写菜名' };
    const ingredientsResult = parseIngredientRows(source.ingredients, { allowEmpty: false, allowEmptyRows: false });
    if (!ingredientsResult.ok) return ingredientsResult;
    const ingredients = ingredientsResult.value;
    const kcalResult = parseKcal(source.kcalText !== undefined ? source.kcalText : source.kcalPer100g);
    if (!kcalResult.ok) return { ok: false, code: 'KCAL_INVALID', error: kcalResult.error };
    const stepsResult = parseSteps(source.steps);
    if (!stepsResult.ok) return stepsResult;
    const category = trim(source.category) || 'hot';
    const portion = parsePortion(source.portionText);
    if (portion === false) return { ok: false, error: '请填写有效的每份重量（最多三位小数）' };
    return {
      ok: true,
      value: {
        name: name,
        ingredients: ingredients,
        steps: stepsResult.value,
        summary: ingredients.map(function (item) { return item.name; }).join(' · '),
        kcalPer100g: kcalResult.value,
        category: category,
        portion,
        art: ART_BY_CATEGORY[category] || 'stirfry'
      }
    };
  }

  function saveFromGarden(model, input, editingId) {
    const unselected = input.ingredients.findIndex(row => !row.stockId);
    if (unselected >= 0) return {ok:false,error:'第 ' + (unselected + 1) + ' 行请从小菜园点选食材'};
    const result = validateInput(input);
    if (!result.ok) return result;
    const deductions = [];
    for (const [index, item] of result.value.ingredients.entries()) {
      const stock = model.pantry.find(p => p.id === input.ingredients[index].stockId);
      if (!stock || stock.name !== item.name || stock.unit !== item.unit || !item.amount) {
        return {ok:false, error:'第 ' + (index + 1) + ' 行请从小菜园点选食材并填写用量'};
      }
      if (stock.staple || editingId) continue;
      if (!Number.isSafeInteger(stock.amount) || stock.amount < item.amount) {
        return {ok:false, error:item.name + '库存不足，请减少用量'};
      }
      deductions.push({stock,item});
    }
    const saved = applyRecipe(model,input,editingId,result.value);
    if (saved.created && deductions.length) {
      saved.item.prepaid = deductions.map(({stock,item}) => {
        stock.amount -= item.amount;
        return {...item};
      });
    }
    return saved;
  }

  // The detail editor only knows the ingredient names, so keep the stored amount unless a new one is typed.
  function mergeDetailIngredients(recipe, rows) {
    const parsed = parseIngredientRows(rows, { allowEmpty: true, allowEmptyRows: true, allowMissingAmount: true });
    if (!parsed.ok) return parsed;
    const previous = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    const ingredients = parsed.value.map(function (item) {
      if (item.amount > 0) return { name: item.name, unit: item.unit, amount: item.amount };
      const old = previous.find(function (row) { return row.name === item.name; });
      if (old) return { name: item.name, unit: old.unit, amount: old.amount };
      return { name: item.name, unit: item.unit, amount: 0 };
    });
    return { ok: true, value: ingredients };
  }

  // Brand new ingredients take their amount out of the garden the first time the amount is filled in.
  function planGardenDeductions(model, recipe, previousIngredients, nextIngredients) {
    const plan = [];
    const known = new Set((previousIngredients || []).map(function (row) { return row.name; }));
    const prepaid = new Set((recipe.prepaid || []).map(function (row) { return row.name + '|' + row.unit; }));
    for (const item of nextIngredients) {
      if (!item.amount) continue;
      if (known.has(item.name)) continue;
      if (prepaid.has(item.name + '|' + item.unit)) continue;
      const stock = model.pantry.find(function (entry) { return entry.name === item.name && entry.unit === item.unit; });
      if (!stock || stock.staple) continue;
      if (!Number.isSafeInteger(stock.amount) || stock.amount < item.amount) {
        return { ok: false, code: 'STOCK_NOT_ENOUGH', error: item.name + '库存不足，请减少用量' };
      }
      plan.push({ stock: stock, item: item });
    }
    return { ok: true, value: plan };
  }

  function applyGardenDeductions(recipe, plan) {
    if (!plan.length) return;
    const prepaid = Array.isArray(recipe.prepaid) ? recipe.prepaid.slice() : [];
    plan.forEach(function (entry) {
      entry.stock.amount -= entry.item.amount;
      prepaid.push({ name: entry.item.name, unit: entry.item.unit, amount: entry.item.amount });
    });
    recipe.prepaid = prepaid;
  }

  function upsert(model, input, editingId) {
    const result = validateInput(input);
    if (!result.ok) return result;
    return applyRecipe(model,input,editingId,result.value);
  }

  function applyRecipe(model,input,editingId,value) {
    if (editingId) {
      const existing = (model.recipes || []).find(function (recipe) { return recipe.id === editingId; });
      if (!existing) return { ok: false, code: 'NOT_FOUND', error: '菜谱不存在' };
      existing.name = value.name;
      existing.ingredients = value.ingredients;
      existing.summary = value.summary;
      existing.kcalPer100g = value.kcalPer100g;
      existing.category = value.category;
      existing.categoryEdited = true;
      existing.portion = value.portion;
      existing.art = value.art;
      if (input && input.steps !== undefined) existing.steps = value.steps;
      return { ok: true, item: existing, created: false };
    }
    const recipe = Object.assign({
      id: 'r-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
      price: 0,
      rating: null
    }, value);
    model.recipes.push(recipe);
    model.prefs.recipeOrder = Array.isArray(model.prefs.recipeOrder) ? model.prefs.recipeOrder : [];
    if (model.prefs.recipeOrder.indexOf(recipe.id) < 0) model.prefs.recipeOrder.push(recipe.id);
    return { ok: true, item: recipe, created: true };
  }

  function updateMeta(model, id, input) {
    const source = input && typeof input === 'object' ? input : {};
    const payload = {};
    if (source.kcalText !== undefined || source.kcalPer100g !== undefined) {
      payload.kcalText = source.kcalText !== undefined ? source.kcalText : source.kcalPer100g;
    }
    if (source.rating !== undefined || source.ratingText !== undefined) {
      payload.rating = source.rating !== undefined ? source.rating : source.ratingText;
    }
    return updateDetails(model, id, payload);
  }

  function updateDetails(model, id, input) {
    const recipe = (model.recipes || []).find(function (item) { return item.id === id; });
    if (!recipe) return { ok: false, code: 'NOT_FOUND', error: '菜谱不存在' };
    const source = input && typeof input === 'object' ? input : {};
    let kcalPer100g = recipe.kcalPer100g;
    if (Object.prototype.hasOwnProperty.call(source, 'kcalText') || Object.prototype.hasOwnProperty.call(source, 'kcalPer100g')) {
      const raw = Object.prototype.hasOwnProperty.call(source, 'kcalText') ? source.kcalText : source.kcalPer100g;
      const kcalResult = parseKcal(raw);
      if (!kcalResult.ok) return { ok: false, code: 'KCAL_INVALID', error: kcalResult.error };
      kcalPer100g = kcalResult.value;
    }
    let rating = recipe.rating;
    if (Object.prototype.hasOwnProperty.call(source, 'rating')) {
      const ratingResult = parseRating(source.rating);
      if (!ratingResult.ok) return { ok: false, code: 'RATING_INVALID', error: ratingResult.error };
      rating = ratingResult.value;
    }
    let ingredients = recipe.ingredients;
    let deductions = null;
    if (Object.prototype.hasOwnProperty.call(source, 'ingredients')) {
      const merged = mergeDetailIngredients(recipe, source.ingredients);
      if (!merged.ok) return merged;
      const plan = planGardenDeductions(model, recipe, recipe.ingredients, merged.value);
      if (!plan.ok) return plan;
      ingredients = merged.value;
      deductions = plan.value;
    }
    let steps = recipe.steps || [];
    if (Object.prototype.hasOwnProperty.call(source, 'steps')) {
      const parsedSteps = parseSteps(source.steps);
      if (!parsedSteps.ok) return parsedSteps;
      steps = parsedSteps.value;
    }
    if (source.portionText !== undefined) {
      const portion = parsePortion(source.portionText);
      if (portion === false) return { ok: false, error: '请填写有效的每份重量（最多三位小数）' };
      recipe.portion = portion;
    }
    if (Object.hasOwn(ART_BY_CATEGORY, source.category) && source.category !== recipe.category) {
      recipe.category = source.category;
      recipe.categoryEdited = true;
      recipe.art = ART_BY_CATEGORY[source.category];
    }
    recipe.kcalPer100g = kcalPer100g;
    recipe.rating = rating;
    recipe.ingredients = ingredients;
    applyGardenDeductions(recipe, deductions || []);
    recipe.steps = steps;
    recipe.summary = ingredients.map(function (item) { return item.name; }).join(' · ');
    return { ok: true, item: recipe };
  }

  function remove(model, id) {
    const index = (model.recipes || []).findIndex(function (recipe) { return recipe.id === id; });
    if (index < 0) return { ok: false, code: 'NOT_FOUND', error: '菜谱不存在' };
    const recipe = model.recipes[index];
    model.recipes.splice(index, 1);
    if (model.prefs) {
      model.prefs.favorites = [];
      model.prefs.recipeOrder = (model.prefs.recipeOrder || []).filter(function (item) { return item !== id; });
      if (model.prefs.cart) delete model.prefs.cart[id];
      if (model.prefs.cookDraft) delete model.prefs.cookDraft[id];
    }
    (model.batches || []).forEach(function (batch) {
      if (batch.recipeId === id) batch.recipeId = null;
    });
    (model.meals || []).forEach(function (meal) {
      if (meal.recipeId === id) meal.recipeId = null;
    });
    return {
      ok: true,
      recipe: recipe,
      retainedSnapshots: {
        batches: (model.batches || []).filter(function (batch) { return batch.recipeName === recipe.name; }).length,
        meals: (model.meals || []).filter(function (meal) { return meal.recipeName === recipe.name; }).length,
        servings: (model.servings || []).filter(function (serving) { return serving.recipeName === recipe.name; }).length,
        shopping: (model.shopping || []).filter(function (item) {
          return (item.sources || []).indexOf(recipe.name) >= 0;
        }).length
      }
    };
  }

  function searchByName(model, query) {
    const text = trim(query).toLowerCase();
    if (!text) return (model.recipes || []).slice();
    return (model.recipes || []).filter(function (recipe) {
      return trim(recipe.name).toLowerCase().indexOf(text) >= 0;
    });
  }

  function kcalText(recipe) {
    if (!recipe || recipe.kcalPer100g === null || recipe.kcalPer100g === undefined) return '未填 kcal';
    return decimal.format(recipe.kcalPer100g) + ' kcal/100g';
  }

  function ingredientCount(recipe) {
    return recipe && Array.isArray(recipe.ingredients) ? recipe.ingredients.length : 0;
  }

  function detailView(recipe) {
    if (!recipe) return null;
    return {
      id: recipe.id,
      name: recipe.name,
      kcalPer100g: recipe.kcalPer100g,
      kcalText: kcalText(recipe),
      rating: recipe.rating,
      steps: Array.isArray(recipe.steps) ? recipe.steps.slice() : [],
      ingredientCount: ingredientCount(recipe),
      ingredients: (recipe.ingredients || []).map(function (item) {
        return {
          name: item.name,
          unit: item.unit,
          amount: item.amount,
          amountText: decimal.format(item.amount) + ' ' + item.unit
        };
      })
    };
  }

  return Object.freeze({
    owner: 'W1',
    ready: true,
    ART_BY_CATEGORY: Object.freeze(ART_BY_CATEGORY),
    COMMON_UNITS: COMMON_UNITS,
    validateInput: validateInput,
    upsert: upsert,
    saveFromGarden,
    updateMeta: updateMeta,
    updateDetails: updateDetails,
    remove: remove,
    searchByName: searchByName,
    kcalText: kcalText,
    ingredientCount: ingredientCount,
    detailView: detailView
  });
});
