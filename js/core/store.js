(function (root, factory) {
  'use strict';
  const api = factory(root);
  root.HCF = root.HCF || {};
  root.HCF.store = api;
  root.HCF.registerModule = root.HCF.registerModule || function (name, value) {
    const HCF = root.HCF;
    HCF.modules = HCF.modules || {};
    const parts = String(name).split('.');
    let target = HCF;
    for (const part of parts) {
      target[part] = target[part] || {};
      target = target[part];
    }
    Object.assign(target, value || {});
    HCF.modules[name] = { api: target, owner: value && value.owner ? value.owner : null };
    return target;
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const STORE_KEY = 'kitchen-garden-v1';
  const MODEL_VERSION = 2;
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('./decimal.js') : null);

  const MAX_ID_CHARS = 40;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function newId(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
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

  function localTodayLabel(date) {
    const value = date instanceof Date ? date : new Date();
    return (value.getMonth() + 1) + '月' + value.getDate() + '日';
  }

  function toText(value) {
    return String(value == null ? '' : value).trim();
  }

  function toScaled(value) {
    if (value === null || value === undefined || value === '') return null;
    try {
      return decimal.parse(typeof value === 'number' ? value : String(value));
    } catch (_) {
      return null;
    }
  }

  function safeScaledOrZero(value) {
    if (Number.isSafeInteger(value)) return value;
    const parsed = toScaled(value);
    return parsed === null ? 0 : parsed;
  }

  function safeIntegerOrNull(value) {
    return Number.isSafeInteger(value) ? value : null;
  }

  function legacyScaled(value) {
    if (value === null || value === undefined || value === '') return 0;
    try {
      return decimal.parse(String(value));
    } catch (_) {
      return 0;
    }
  }

  function seedRecipes() {
    return [
      { id: 'd1', category: 'hot', name: '番茄炒蛋', price: 18, rating: null, ingredients: [], steps: [], summary: '番茄 · 鸡蛋 · 葱', kcalPer100g: null, art: 'tomato' },
      { id: 'd2', category: 'hot', name: '青椒肉丝', price: 26, rating: null, ingredients: [], steps: [], summary: '青椒 · 猪里脊 · 姜', kcalPer100g: null, art: 'stirfry' },
      { id: 'd3', category: 'hot', name: '蒜香排骨', price: 32, rating: null, ingredients: [], steps: [], summary: '排骨 · 蒜 · 生抽', kcalPer100g: null, art: 'stirfry' },
      { id: 'd4', category: 'soup', name: '番茄蛋汤', price: 12, rating: null, ingredients: [], steps: [], summary: '番茄 · 鸡蛋 · 葱', kcalPer100g: null, art: 'soup' },
      { id: 'd5', category: 'soup', name: '菌菇豆腐汤', price: 16, rating: null, ingredients: [], steps: [], summary: '菌菇 · 嫩豆腐 · 姜', kcalPer100g: null, art: 'soup' },
      { id: 'd6', category: 'staple', name: '蛋炒饭', price: 20, rating: null, ingredients: [], steps: [], summary: '米饭 · 鸡蛋 · 胡萝卜', kcalPer100g: null, art: 'rice' },
      { id: 'd7', category: 'staple', name: '葱油拌面', price: 16, rating: null, ingredients: [], steps: [], summary: '面条 · 小葱 · 生抽', kcalPer100g: null, art: 'noodles' },
      { id: 'd8', category: 'staple', name: '咖喱鸡饭', price: 28, rating: null, ingredients: [], steps: [], summary: '鸡腿肉 · 土豆 · 咖喱', kcalPer100g: null, art: 'rice' },
      { id: 'd9', category: 'light', name: '鸡胸肉沙拉', price: 24, rating: null, ingredients: [], steps: [], summary: '鸡胸肉 · 生菜 · 小番茄', kcalPer100g: null, art: 'salad' },
      { id: 'd10', category: 'light', name: '凉拌黄瓜', price: 10, rating: null, ingredients: [], steps: [], summary: '黄瓜 · 蒜 · 香醋', kcalPer100g: null, art: 'salad' },
      { id: 'd11', category: 'sweet', name: '红糖糍粑', price: 14, rating: null, ingredients: [], steps: [], summary: '糯米 · 红糖 · 黄豆粉', kcalPer100g: null, art: 'dessert' },
      { id: 'd12', category: 'sweet', name: '桂花酒酿圆子', price: 16, rating: null, ingredients: [], steps: [], summary: '酒酿 · 小圆子 · 桂花', kcalPer100g: null, art: 'dessert' }
    ];
  }

  function seed() {
    const recipes = seedRecipes().map(recipe => normalizeRecipe(recipe));
    return {
      version: MODEL_VERSION,
      recipes: recipes,
      pantry: [],
      batches: [],
      meals: [],
      servings: [],
      goal: { enabled: false, kcal: null },
      shopping: [],
      prefs: {
        favorites: [],
        recipeOrder: recipes.map(function (recipe) { return recipe.id; }),
        cart: {},
        cookDraft: {},
        unitWeights: {},
        plans: [],
        checks: { favorites: [], cartPrepared: [], me: [] },
        ui: { defaultUnit: '克' }
      }
    };
  }

  function normalizeRecipe(raw, options) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const opts = options || {};
    const ingredients = Array.isArray(source.ingredients) ? source.ingredients.map(function (item) {
      return {
        name: toText(item && item.name),
        unit: toText(item && item.unit) || '克',
        amount: safeScaledOrZero(item && item.amount)
      };
    }).filter(function (item) { return item.name && item.unit; }) : [];
    // v0.0.7 built-ins kept their ingredient names only in the summary.
    if (!ingredients.length && /^d\d+$/.test(source.id) && source.summary) {
      toText(source.summary).split(' · ').forEach(name => {
        if (name.trim()) ingredients.push({ name: name.trim(), unit: name === '鸡蛋' ? '个' : '克', amount: 0 });
      });
    }
    const category = toText(source.category || source.cat);
    const steps = Array.isArray(source.steps) ? source.steps.map(toText).filter(Boolean) : [];
    let rating = null;
    if (!opts.clearRating && source.rating !== null && source.rating !== undefined && source.rating !== '') {
      const value = Number(source.rating);
      if (Number.isFinite(value)) rating = Math.min(5, Math.max(0, Math.round(value * 2) / 2));
    }
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('r'),
      name: toText(source.name),
      ingredients: ingredients,
      ...(Array.isArray(source.prepaid) ? {prepaid:source.prepaid.filter(row =>
        row && typeof row.name === 'string' && typeof row.unit === 'string' &&
        Number.isSafeInteger(row.amount) && row.amount > 0 && row.amount <= 999999000
      ).map(normalizeSnapshotItem)} : {}),
      steps: steps,
      summary: toText(source.summary),
      kcalPer100g: safeIntegerOrNull(source.kcalPer100g),
      category: category === 'light' && source.name === '鸡胸肉沙拉' && source.id === 'd9' && !source.categoryEdited
        ? 'hot' : (['hot','mixed','light','soup','staple','sweet','fruit','takeout','canteen'].includes(category) ? category : 'hot'),
      categoryEdited: Boolean(source.categoryEdited),
      portion: Number.isSafeInteger(source.portion) && source.portion > 0 ? source.portion : null,
      price: Number.isFinite(Number(source.price)) ? Math.max(0, Number(source.price)) : 0,
      rating: rating,
      coverPhotoId: toText(source.coverPhotoId) || null,
      art: toText(source.art) || 'stirfry'
    };
  }

  function normalizePantryItem(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('p'),
      name: toText(source.name),
      unit: toText(source.unit) || '克',
      amount: source.amount === null ? null : safeScaledOrZero(source.amount),
      ...(source.category ? {category:toText(source.category)} : {}),
      staple: Boolean(source.staple)
    };
  }

  function normalizeSnapshotItem(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      name: toText(source.name),
      unit: toText(source.unit) || '克',
      amount: safeScaledOrZero(source.amount)
    };
  }

  function normalizeDeduction(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const result = {
      name: toText(source.name),
      unit: toText(source.unit) || '克',
      demand: safeScaledOrZero(source.demand),
      actual: safeScaledOrZero(source.actual)
    };
    if (Number.isSafeInteger(source.stockBefore)) result.stockBefore = source.stockBefore;
    if (Number.isSafeInteger(source.stockAfter)) result.stockAfter = source.stockAfter;
    return result;
  }

  function normalizeBatch(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const cookedAt = toText(source.cookedAt) || localDateTime(new Date());
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('b'),
      recipeId: toText(source.recipeId) || null,
      recipeName: toText(source.recipeName),
      date: /^\d{4}-\d{2}-\d{2}$/.test(toText(source.date)) ? toText(source.date) : cookedAt.slice(0, 10),
      cookedAt: cookedAt,
      requirements: Array.isArray(source.requirements) ? source.requirements.map(normalizeSnapshotItem) : [],
      deductions: Array.isArray(source.deductions) ? source.deductions.map(normalizeDeduction) : [],
      kcalPer100g: safeIntegerOrNull(source.kcalPer100g),
      coverPhotoId: toText(source.coverPhotoId) || null
    };
  }

  function normalizeServing(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const kcal = safeIntegerOrNull(source.kcal);
    const sourceType = ['weight', 'manual', 'unfilled'].indexOf(source.source) >= 0
      ? source.source
      : (kcal === null ? 'unfilled' : 'manual');
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('sv'),
      batchId: toText(source.batchId) || null,
      recipeName: toText(source.recipeName),
      date: /^\d{4}-\d{2}-\d{2}$/.test(toText(source.date)) ? toText(source.date) : localDate(),
      weight: safeIntegerOrNull(source.weight),
      kcal: kcal,
      source: sourceType
    };
  }

  function normalizeMeal(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const date = /^\d{4}-\d{2}-\d{2}$/.test(toText(source.date)) ? toText(source.date) : localDate();
    const kcal = safeIntegerOrNull(source.kcal);
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('meal'),
      recipeId: toText(source.recipeId) || null,
      recipeName: toText(source.recipeName),
      ...(Number.isInteger(source.share) && source.share>=1 && source.share<=100 ? {share:source.share} : {}),
      date: date,
      cookedAt: toText(source.cookedAt) || localDateTime(new Date()),
      kcal: kcal !== null && kcal >= 0 ? kcal : null,
      ingredients: Array.isArray(source.ingredients) ? source.ingredients.map(normalizeSnapshotItem) : []
    };
  }

  function normalizeGoal(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const kcal = safeIntegerOrNull(source.kcal !== undefined ? source.kcal : source.dailyKcal);
    return { enabled: Boolean(source.enabled), kcal: kcal };
  }

  function normalizeShoppingItem(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    return {
      id: toText(source.id).slice(0, MAX_ID_CHARS) || newId('sh'),
      name: toText(source.name),
      unit: toText(source.unit) || '克',
      amount: safeScaledOrZero(source.amount),
      sources: Array.isArray(source.sources) ? source.sources.map(toText).filter(Boolean) : [],
      checked: Boolean(source.checked),
      manual: Boolean(source.manual),
      invalid: Boolean(source.invalid),
      invalidReason: toText(source.invalidReason) || null
    };
  }

  function normalizeCookDraft(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const kcal = safeIntegerOrNull(source.kcal);
    const grams = safeIntegerOrNull(source.grams);
    return {
      checked: Boolean(source.checked),
      kcal: kcal !== null && kcal >= 0 ? kcal : null,
      kcalTouched: Boolean(source.kcalTouched),
      customRows: Boolean(source.customRows),
      grams: grams !== null && grams >= 0 ? grams : null,
      gramsOn: Boolean(source.gramsOn),
      ingredients: Array.isArray(source.ingredients) ? source.ingredients.map(row => {
        const item = normalizeSnapshotItem(row);
        if (row && row.amount === null) item.amount = null;
        return item;
      }) : []
    };
  }

  function normalizePrefs(raw, recipes, legacy) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const recipeIds = recipes.map(function (recipe) { return recipe.id; });
    const recipeIdSet = new Set(recipeIds);
    const order = Array.isArray(source.recipeOrder) ? source.recipeOrder.map(toText).filter(Boolean) : recipeIds.slice();
    for (const id of recipeIds) if (order.indexOf(id) < 0) order.push(id);
    const cart = {};
    if (source.cart && typeof source.cart === 'object') {
      for (const key of Object.keys(source.cart)) {
        const qty = Number(source.cart[key]);
        if (recipeIdSet.has(key) && Number.isSafeInteger(qty) && qty > 0) cart[key] = 1;
      }
    }
    const cookDraft = {};
    if (!legacy && source.cookDraft && typeof source.cookDraft === 'object') {
      for (const key of Object.keys(source.cookDraft)) {
        if (recipeIdSet.has(key)) cookDraft[key] = normalizeCookDraft(source.cookDraft[key]);
      }
    }
    const checks = source.checks && typeof source.checks === 'object' ? source.checks : {};
    const ui = source.ui && typeof source.ui === 'object' ? source.ui : {};
    return {
      favorites: [],
      recipeOrder: order,
      cart: cart,
      cookDraft: cookDraft,
      unitWeights: Object.fromEntries(Object.entries(source.unitWeights || {}).filter(
        ([key, grams]) => key.length <= 256 && Number.isFinite(grams) && grams > 0 && grams <= 999999
      )),
      plans: Array.isArray(source.plans) ? source.plans.filter(p => p && toText(p.name)).map(p => ({
        id: toText(p.id).slice(0, MAX_ID_CHARS) || newId('plan'),
        name: toText(p.name).slice(0,120),
        completed: /^\d{4}-\d{2}-\d{2}$/.test(p.completed) ? p.completed : ''
      })) : [],
      checks: {
        favorites: Array.isArray(checks.favorites) ? checks.favorites.map(toText) : [],
        cartPrepared: Array.isArray(checks.cartPrepared) ? checks.cartPrepared.map(toText) : [],
        me: Array.isArray(checks.me) ? checks.me.map(toText) : []
      },
      ui: { defaultUnit: toText(ui.defaultUnit) || '克' }
    };
  }

  function normalizeModel(raw) {
    if (!raw || typeof raw !== 'object') return seed();
    const legacy = raw.version !== MODEL_VERSION;
    const recipes = Array.isArray(raw.recipes) ? raw.recipes.map(function (recipe) {
      return normalizeRecipe(recipe, { clearRating: legacy });
    }) : [];
    return {
      version: MODEL_VERSION,
      recipes: recipes,
      pantry: Array.isArray(raw.pantry) ? raw.pantry.map(normalizePantryItem) : [],
      batches: Array.isArray(raw.batches) ? raw.batches.map(normalizeBatch) : [],
      meals: !legacy && Array.isArray(raw.meals) ? raw.meals.map(normalizeMeal).filter(function (meal) {
        return Boolean(meal.recipeName);
      }) : [],
      servings: legacy ? [] : (Array.isArray(raw.servings) ? raw.servings.map(normalizeServing) : []),
      ...(raw.health && typeof raw.health === 'object' ? {health:clone(raw.health)} : {}),
      goal: legacy ? { enabled: false, kcal: null } : normalizeGoal(raw.goal),
      shopping: Array.isArray(raw.shopping) ? raw.shopping.map(normalizeShoppingItem) : [],
      prefs: normalizePrefs(raw.prefs, recipes, legacy)
    };
  }

  function migrateLegacy(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const legacyStock = Array.isArray(source.stock) ? source.stock : [];
    const stockById = {};
    const pantry = legacyStock.map(function (item) {
      const converted = {
        id: toText(item.id) || newId('p'),
        name: toText(item.name),
        unit: toText(item.unit) || '克',
        amount: legacyScaled(item.amount),
        staple: false
      };
      stockById[converted.id] = converted;
      return converted;
    });
    const legacyDishes = Array.isArray(source.dishes) ? source.dishes : seedRecipes();
    const recipes = legacyDishes.map(function (dish) {
      const ingredients = Array.isArray(dish.recipe) ? dish.recipe.map(function (row) {
        const stock = stockById[row.id];
        return stock ? { name: stock.name, unit: stock.unit, amount: legacyScaled(row.amount) } : null;
      }).filter(Boolean) : [];
      return normalizeRecipe({
        id: dish.id,
        name: dish.name,
        ingredients: ingredients,
        steps: [],
        summary: toText(dish.ingredients) || ingredients.map(function (item) { return item.name; }).join(' · '),
        kcalPer100g: null,
        category: dish.cat || dish.category || 'hot',
        price: dish.price,
        rating: null,
        art: dish.art
      });
    });
    return normalizeModel({
      version: 1,
      recipes: recipes,
      pantry: pantry,
      batches: [],
      servings: [],
      goal: { enabled: false, kcal: null },
      shopping: [],
      prefs: {
        favorites: [],
        recipeOrder: legacyDishes.map(function (dish) { return toText(dish.id); }),
        cart: source.cart || {},
        plans: [],
        checks: { favorites: [], cartPrepared: [], me: [] },
        ui: { defaultUnit: '克' }
      }
    });
  }

  function getStorage() {
    try {
      return typeof root.localStorage !== 'undefined' ? root.localStorage : null;
    } catch (_) {
      return null;
    }
  }

  let current = null;
  const listeners = new Set();

  function load(storage) {
    const backing = storage || getStorage();
    let raw = null;
    if (backing) {
      try {
        raw = JSON.parse(backing.getItem(STORE_KEY) || 'null');
      } catch (_) {
        raw = null;
      }
    }
    if (!raw || typeof raw !== 'object') {
      current = seed();
    } else if (raw.version === MODEL_VERSION && Array.isArray(raw.recipes)) {
      current = normalizeModel(raw);
    } else if (Array.isArray(raw.recipes) && (raw.version === 1 || raw.version === undefined)) {
      current = normalizeModel(raw);
    } else if (raw.dishes || raw.stock || raw.cart) {
      current = migrateLegacy(raw);
    } else {
      current = seed();
    }
    return current;
  }

  function get() {
    if (!current) load();
    return current;
  }

  function save(storage) {
    if (!current) load();
    const backing = storage || getStorage();
    if (!backing) return false;
    try {
      backing.setItem(STORE_KEY, JSON.stringify(current));
      return true;
    } catch (_) {
      return false;
    }
  }

  function emit() {
    const snapshot = get();
    listeners.forEach(function (listener) { listener(snapshot); });
  }

  // Persist the whole meal, stock and cart in one localStorage write before publishing it.
  function commitMeal(next, storage) {
    const previous = current;
    current = next;
    if (!save(storage)) { current = previous; return false; }
    emit();
    return true;
  }

  function commit(storage) {
    const saved = save(storage);
    emit();
    return saved;
  }

  function update(mutator, storage) {
    const draft = get();
    const result = mutator(draft);
    current = normalizeModel(result || draft);
    save(storage);
    emit();
    return current;
  }

  function replace(next, storage) {
    current = normalizeModel(next);
    save(storage);
    emit();
    return current;
  }

  function reset(storage) {
    current = seed();
    save(storage);
    emit();
    return current;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return function () { listeners.delete(listener); };
  }

  function recipeSummary(recipe) {
    if (!recipe) return '';
    if (Array.isArray(recipe.ingredients) && recipe.ingredients.length) {
      return recipe.ingredients.map(function (item) { return item.name; }).join(' · ');
    }
    return recipe.summary || '';
  }

  function findRecipe(model, id) {
    const source = model || get();
    return source.recipes.find(function (recipe) { return recipe.id === id; }) || null;
  }

  function findPantry(model, name, unit) {
    const source = model || get();
    const targetName = toText(name);
    const targetUnit = toText(unit);
    return source.pantry.find(function (item) { return item.name === targetName && item.unit === targetUnit; }) || null;
  }

  const util = Object.freeze({
    clone: clone,
    newId: newId,
    escapeHtml: escapeHtml,
    toText: toText,
    toScaled: toScaled,
    localDate: localDate,
    localDateTime: localDateTime,
    localTodayLabel: localTodayLabel,
    recipeSummary: recipeSummary,
    findRecipe: findRecipe,
    findPantry: findPantry
  });

  return Object.freeze({
    STORE_KEY: STORE_KEY,
    MODEL_VERSION: MODEL_VERSION,
    util: util,
    seed: seed,
    normalize: normalizeModel,
    migrateLegacy: migrateLegacy,
    load: load,
    get: get,
    save: save,
    commit: commit,
    commitMeal: commitMeal,
    update: update,
    replace: replace,
    reset: reset,
    subscribe: subscribe
  });
});
