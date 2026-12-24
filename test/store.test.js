const test = require('node:test');
const assert = require('node:assert/strict');
const store = require('../js/core/store.js');

function memoryStorage(initial) {
  const values = new Map();
  if (initial !== undefined) values.set(store.STORE_KEY, JSON.stringify(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    dump() { return JSON.parse(values.get(store.STORE_KEY)); }
  };
}

test('seed model is complete and versioned', () => {
  const model = store.seed();
  assert.equal(model.version, 2);
  assert.equal(model.recipes.length, 12);
  assert.equal(model.pantry.length, 0);
  assert.deepEqual(model.batches, []);
  assert.deepEqual(model.servings, []);
  assert.deepEqual(model.shopping, []);
  assert.deepEqual(model.goal, { enabled: false, kcal: null });
  assert.deepEqual(model.prefs.favorites, []);
});

test('legacy dishes and stock migrate to name plus unit text', () => {
  const model = store.migrateLegacy({
    stock: [{ id: 's1', name: '鸡蛋', unit: '个', amount: 6 }],
    dishes: [{
      id: 'd1',
      name: '番茄炒蛋',
      cat: 'hot',
      price: 18,
      rating: 4.9,
      ingredients: '番茄 · 鸡蛋',
      recipe: [{ id: 's1', amount: 2 }],
      fav: true
    }],
    cart: { d1: 1 }
  });
  assert.equal(model.pantry[0].amount, 6000);
  assert.deepEqual(model.recipes[0].ingredients, [{ name: '鸡蛋', unit: '个', amount: 2000 }]);
  assert.deepEqual(model.prefs.favorites, []);
  assert.deepEqual(model.prefs.cart, { d1: 1 });
});

test('v1 load and save preserve trimmed names without lowercasing', () => {
  const storage = memoryStorage({
    version: 1,
    recipes: [{ id: 'r1', name: '  MiXeD  ', ingredients: [], kcalPer100g: null, category: 'hot', price: 1, rating: 4.8, art: 'stirfry' }],
    pantry: [{ id: 'p1', name: ' 葱 ', unit: '根', amount: 2000, staple: false }],
    batches: [],
    servings: [],
    goal: { enabled: true, kcal: 1800000 },
    shopping: [],
    prefs: { favorites: ['r1'], recipeOrder: ['r1'], cart: { r1: 2 }, checks: {}, ui: { defaultUnit: '克' } }
  });
  const model = store.load(storage);
  assert.equal(model.recipes[0].name, 'MiXeD');
  assert.equal(model.pantry[0].name, '葱');
  assert.equal(store.save(storage), true);
  assert.equal(storage.dump().version, 2);
  assert.equal(storage.dump().recipes[0].name, 'MiXeD');
});

test('util summary falls back to the display-only legacy summary', () => {
  const recipe = { ingredients: [], summary: '番茄 · 鸡蛋 · 葱' };
  assert.equal(store.util.recipeSummary(recipe), '番茄 · 鸡蛋 · 葱');
  recipe.ingredients = [{ name: '番茄', unit: '克', amount: 200000 }];
  assert.equal(store.util.recipeSummary(recipe), '番茄');
});
