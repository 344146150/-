import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const store = require('../js/core/store.js');
const recipes = require('../js/domain/recipes.js');
const intake = require('../js/domain/intake.js');
const backup = require('../js/domain/backup.js');
const zip = require('../js/core/zip.js');

function memoryStorage(initial) {
  const values = new Map();
  if (initial !== undefined) values.set(store.STORE_KEY, JSON.stringify(initial));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    dump() { return JSON.parse(values.get(store.STORE_KEY)); }
  };
}

function makeImportStore(initial) {
  let current = store.normalize(initial);
  return {
    get() { return current; },
    replace(next) { current = store.normalize(next); return current; }
  };
}

function makeFiles() {
  let photos = [];
  return {
    async getAllPhotos() { return photos.slice(); },
    async replacePhotos(next) { photos = (next || []).slice(); return photos.length; },
    ids() { return photos.map((photo) => photo.id); }
  };
}

test('v0.0.7 seed and v1 migration clear old ratings, serving records, goals and favorites', () => {
  const seeded = store.seed();
  assert.equal(seeded.version, 2);
  assert.equal(seeded.recipes.every((recipe) => recipe.rating === null), true);
  assert.equal(seeded.recipes.every((recipe) => Array.isArray(recipe.steps) && recipe.steps.length === 0), true);
  assert.deepEqual(seeded.meals, []);
  assert.deepEqual(seeded.servings, []);
  assert.deepEqual(seeded.prefs.favorites, []);
  assert.deepEqual(seeded.goal, { enabled: false, kcal: null });

  const storage = memoryStorage({
    version: 1,
    recipes: [{
      id: 'r1', name: '番茄炒蛋', ingredients: [{ name: '番茄', unit: '克', amount: 200000 }],
      kcalPer100g: 150000, category: 'hot', price: 18, rating: 4.9, art: 'tomato'
    }],
    pantry: [{ id: 'p1', name: '番茄', unit: '克', amount: 500000, staple: false }],
    batches: [{ id: 'b1', recipeId: 'r1', recipeName: '番茄炒蛋', date: '2026-12-20', cookedAt: '2026-12-20T12:00:00+08:00', requirements: [], deductions: [] }],
    servings: [{ id: 'sv1', batchId: 'b1', recipeName: '番茄炒蛋', date: '2026-12-20', weight: null, kcal: 360000, source: 'manual' }],
    goal: { enabled: true, kcal: 1800000 },
    shopping: [{ id: 'sh1', name: '纸巾', unit: '包', amount: 1000, sources: [], checked: false, manual: true, invalid: false, invalidReason: null }],
    prefs: {
      favorites: ['r1'],
      recipeOrder: ['r1'],
      cart: { r1: 2 },
      cookDraft: { r1: { checked: true, kcal: 360000, kcalTouched: true, ingredients: [] } },
      checks: { favorites: ['r1'], cartPrepared: [], me: [] },
      ui: { defaultUnit: '克' }
    }
  });
  const loaded = store.load(storage);
  assert.equal(loaded.version, 2);
  assert.equal(loaded.recipes[0].rating, null);
  assert.equal(loaded.recipes[0].kcalPer100g, 150000);
  assert.deepEqual(loaded.servings, []);
  assert.deepEqual(loaded.meals, []);
  assert.deepEqual(loaded.goal, { enabled: false, kcal: null });
  assert.deepEqual(loaded.prefs.favorites, []);
  assert.deepEqual(loaded.prefs.cart, { r1: 1 });
  assert.deepEqual(loaded.prefs.cookDraft, {});
  assert.equal(loaded.pantry[0].amount, 500000);
  assert.equal(loaded.shopping[0].name, '纸巾');
  assert.equal(loaded.batches.length, 1);
});

test('dish details support half-star ratings, kcal per 100g, units and editable steps', () => {
  const model = store.seed();
  for (const rating of [0, 0.5, 1.5, 5, null]) {
    const result = recipes.updateDetails(model, 'd1', { rating });
    assert.equal(result.ok, true);
    assert.equal(model.recipes[0].rating, rating);
  }
  assert.equal(recipes.updateDetails(model, 'd1', { rating: 5.5 }).ok, false);
  assert.equal(recipes.updateDetails(model, 'd1', { rating: 1.2 }).ok, false);

  const saved = recipes.updateDetails(model, 'd1', {
    kcalText: '123.5',
    rating: 3.5,
    ingredients: [
      { name: '番茄', amountText: '200', unit: '克' },
      { name: '鸡蛋', amountText: '2', unit: '个' },
      { name: '葱', amountText: '1', unit: '支' },
      { name: '', amountText: '', unit: '克' }
    ],
    steps: ['切番茄', '打鸡蛋', '下锅翻炒']
  });
  assert.equal(saved.ok, true);
  assert.equal(model.recipes[0].kcalPer100g, 123500);
  assert.equal(model.recipes[0].rating, 3.5);
  assert.deepEqual(model.recipes[0].ingredients.map((item) => item.unit), ['克', '个', '支']);
  assert.deepEqual(model.recipes[0].steps, ['切番茄', '打鸡蛋', '下锅翻炒']);
  assert.equal(intake.per100Text(model.recipes[0]), '123.5 kcal/100g');

  recipes.updateDetails(model, 'd1', { kcalText: '', ingredients: [], steps: ['只剩一步'] });
  assert.equal(model.recipes[0].kcalPer100g, null);
  assert.equal(intake.per100Text(model.recipes[0]), '未填 kcal');
  assert.deepEqual(model.recipes[0].ingredients, []);
  assert.deepEqual(model.recipes[0].steps, ['只剩一步']);
});

test('search matches dish names only', () => {
  const model = store.seed();
  recipes.updateDetails(model, 'd1', { ingredients: [{ name: '鸡蛋', amountText: '2', unit: '个' }] });
  assert.equal(recipes.searchByName(model, '番茄').length, 2);
  assert.equal(recipes.searchByName(model, '鸡蛋').length, 0);
  assert.equal(recipes.searchByName(model, '热炒').length, 0);
});

test('per-serving kcal uses the average of confirmed meal totals and accumulates daily totals', () => {
  const model = store.seed();
  model.prefs.cart = { d1: 1 };
  assert.equal(intake.servingText(model, model.recipes[0]), '未填 kcal');

  const first = intake.confirmDishes(model, {
    date: '2026-12-22',
    dishes: [{ recipeId: 'd1', kcal: 360000, ingredients: [{ name: '番茄', unit: '克', amount: 200000 }] }]
  });
  assert.equal(first.ok, true);
  assert.equal(intake.servingText(model, model.recipes[0]), '约 360 kcal/份');
  assert.deepEqual(model.prefs.cart, {});
  assert.equal(intake.todayTotal(model, '2026-12-22'), 360000);

  intake.confirmDishes(model, {
    date: '2026-12-22',
    dishes: [{ recipeId: 'd1', kcal: 420000, ingredients: [{ name: '番茄', unit: '克', amount: 200000 }] }]
  });
  intake.confirmDishes(model, {
    date: '2026-12-22',
    dishes: [{ recipeId: 'd1', kcal: 390000, ingredients: [{ name: '番茄', unit: '克', amount: 200000 }] }]
  });
  assert.equal(intake.servingText(model, model.recipes[0]), '约 390 kcal/份');
  assert.equal(intake.todayTotal(model, '2026-12-22'), 1170000);
  assert.deepEqual(intake.history(model), [{ date: '2026-12-22', total: 1170000, count: 3 }]);

  const secondDay = intake.confirmDishes(model, {
    date: '2026-12-23',
    dishes: [{ recipeId: 'd2', kcal: 250000, ingredients: [] }]
  });
  assert.equal(secondDay.ok, true);
  assert.equal(intake.todayTotal(model, '2026-12-23'), 250000);
  assert.equal(intake.history(model)[0].date, '2026-12-23');
  assert.equal(intake.history(model)[1].total, 1170000);

  const rounded = store.seed();
  intake.confirmDishes(rounded, { date: '2026-12-22', dishes: [{ recipeId: 'd1', kcal: 333333, ingredients: [] }] });
  intake.confirmDishes(rounded, { date: '2026-12-22', dishes: [{ recipeId: 'd1', kcal: 333334, ingredients: [] }] });
  assert.equal(intake.averageForRecipe(rounded, 'd1'), 333000);

  assert.equal(intake.confirmDishes(model, {
    date: '2026-12-23',
    dishes: [{ recipeId: 'd3', kcal: null, ingredients: [] }]
  }).code, 'KCAL_REQUIRED');
  assert.equal(intake.confirmDishes(model, {
    date: '2026-12-23',
    dishes: [
      { recipeId: 'd3', kcal: 100000, ingredients: [] },
      { recipeId: 'd3', kcal: 100000, ingredients: [] }
    ]
  }).code, 'DUPLICATE');
});

test('deleting a recipe keeps historical meal totals and daily intake', () => {
  const model = store.seed();
  intake.confirmDishes(model, {
    date: '2026-12-22',
    dishes: [{ recipeId: 'd1', kcal: 360000, ingredients: [] }]
  });
  const removed = recipes.remove(model, 'd1');
  assert.equal(removed.ok, true);
  assert.equal(model.meals[0].recipeId, null);
  assert.equal(model.meals[0].recipeName, '番茄炒蛋');
  assert.equal(intake.todayTotal(model, '2026-12-22'), 360000);
  assert.equal(intake.history(model)[0].count, 1);
});

test('backup v2 roundtrip keeps meals and v1 import normalizes legacy records', async () => {
  const model = store.seed();
  intake.confirmDishes(model, {
    date: '2026-12-22',
    dishes: [{ recipeId: 'd1', kcal: 360000, ingredients: [{ name: '番茄', unit: '克', amount: 200000 }] }]
  });
  const built = backup.buildBackup(model, []);
  assert.equal(built.ok, true);
  assert.equal(built.manifest.version, 2);
  assert.equal(built.stats.meals, 1);
  const parsed = backup.parseBackup(built.bytes);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.model.meals.length, 1);
  assert.equal(parsed.model.meals[0].kcal, 360000);

  const v1Data = {
    version: 1,
    recipes: [{ id: 'r1', name: '旧菜', ingredients: [], summary: '', kcalPer100g: null, category: 'hot', price: 18, rating: 4.9, art: 'stirfry' }],
    pantry: [{ id: 'p1', name: '番茄', unit: '克', amount: 500000, staple: false }],
    batches: [],
    servings: [{ id: 'sv1', batchId: null, recipeName: '旧菜', date: '2026-12-20', weight: null, kcal: 360000, source: 'manual' }],
    goal: { enabled: true, kcal: 1800000 },
    shopping: [{ id: 'sh1', name: '纸巾', unit: '包', amount: 1000, sources: [], checked: false, manual: true, invalid: false, invalidReason: null }],
    prefs: { favorites: ['r1'], recipeOrder: ['r1'], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } }
  };
  const v1Manifest = {
    format: 'hunaochufang-backup', version: 1, exportedAt: '2026-12-20T10:00:00.000Z',
    counts: { recipes: 1, pantry: 1, batches: 0, servings: 1, shopping: 1, photos: 0 },
    photos: []
  };
  const v1Bytes = zip.create([
    { name: 'manifest.json', data: JSON.stringify(v1Manifest) },
    { name: 'data.json', data: JSON.stringify(v1Data) }
  ]);
  const v1Parsed = backup.parseBackup(v1Bytes);
  assert.equal(v1Parsed.ok, true);
  const targetStore = makeImportStore(store.seed());
  const targetFiles = makeFiles();
  const applied = await backup.applyImport(v1Parsed, { store: targetStore, files: targetFiles });
  assert.equal(applied.ok, true);
  const imported = targetStore.get();
  assert.equal(imported.version, 2);
  assert.equal(imported.recipes[0].rating, null);
  assert.deepEqual(imported.servings, []);
  assert.deepEqual(imported.goal, { enabled: false, kcal: null });
  assert.deepEqual(imported.prefs.favorites, []);
  assert.equal(imported.shopping[0].name, '纸巾');
});
