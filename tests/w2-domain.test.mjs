import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const decimal = require('../js/core/decimal.js');
const match = require('../js/domain/match.js');
const batches = require('../js/domain/batches.js');

function modelWith(overrides = {}) {
  return {
    version: 1,
    recipes: [],
    pantry: [],
    batches: [],
    servings: [],
    goal: { enabled: false, kcal: null },
    shopping: [],
    prefs: { favorites: [], recipeOrder: [], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } },
    ...overrides
  };
}

function ingredient(name, unit, amount) {
  return { name, unit, amount: decimal.parse(String(amount)) };
}

function recipe(id, name, ingredients) {
  return { id, name, ingredients, summary: '', kcalPer100g: null, category: 'hot', price: 0, rating: 4.8, art: 'stirfry' };
}

function baseModel() {
  return modelWith({
    pantry: [
      { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 1000, staple: false },
      { id: 'p_tomato', name: '番茄', unit: '克', amount: 200000, staple: false },
      { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
      { id: 'p_salt', name: '盐', unit: '克', amount: 10000, staple: false }
    ],
    recipes: [
      recipe('r_complete', '葱油拌面', [ingredient('番茄', '克', 100), ingredient('葱', '根', 1), ingredient('盐', '克', 1)]),
      recipe('r_partial1', '番茄炒蛋', [ingredient('番茄', '克', 200), ingredient('鸡蛋', '个', 2), ingredient('葱', '根', 1)]),
      recipe('r_partial2', '糖醋番茄', [ingredient('番茄', '克', 200), ingredient('盐', '克', 1), ingredient('糖', '克', 1), ingredient('醋', '克', 1)]),
      recipe('r_hidden', '三缺菜', [ingredient('番茄', '克', 200), ingredient('盐', '克', 1), ingredient('糖', '克', 1), ingredient('醋', '克', 1), ingredient('香油', '克', 1)]),
      recipe('r_unit', '单位不一致菜', [ingredient('鸡蛋', '克', 100), ingredient('番茄', '克', 100)]),
      recipe('r_empty', '空原料菜', [])
    ]
  });
}

test('R4 tiers: exact name+unit, staple exemption, unit mismatch, 1/2/3 missing and empty hidden', () => {
  const model = baseModel();
  const result = match.classify(model);
  assert.deepEqual(result.complete.map((item) => item.recipeId).sort(), ['r_complete']);
  // 葱 is staple with null amount and still exempt only because r_complete only has one complete recipe.
  assert.deepEqual(result.partial.map((item) => item.recipeId).sort(), ['r_partial1', 'r_partial2', 'r_unit']);
  assert.deepEqual(result.hidden.map((item) => item.recipeId).sort(), ['r_empty', 'r_hidden']);

  const partial1 = result.partial.find((item) => item.recipeId === 'r_partial1');
  assert.equal(partial1.missingCount, 1);
  assert.equal(partial1.missing[0].name, '鸡蛋');
  assert.equal(partial1.missing[0].reason, 'shortage');
  assert.equal(partial1.missing[0].shortage, 1000);
  assert.equal(partial1.missing[0].message, '缺 1 个');
  const scallionCheck = partial1.checks.find((item) => item.name === '葱');
  assert.equal(scallionCheck.status, 'exempt');

  const partial2 = result.partial.find((item) => item.recipeId === 'r_partial2');
  assert.equal(partial2.missingCount, 2);
  assert.deepEqual(partial2.missing.map((item) => item.name), ['糖', '醋']);
  assert.ok(partial2.missing.every((item) => item.reason === 'missing' && item.message === '缺 1 克'));

  const unitMismatch = result.partial.find((item) => item.recipeId === 'r_unit');
  assert.equal(unitMismatch.missingCount, 1);
  assert.equal(unitMismatch.missing[0].name, '鸡蛋');
  assert.equal(unitMismatch.missing[0].reason, 'unit_mismatch');
  assert.match(unitMismatch.missing[0].message, /单位不一致/);
  assert.equal(unitMismatch.missing[0].pantryUnit, '个');

  const hidden = result.hidden.find((item) => item.recipeId === 'r_hidden');
  assert.equal(hidden.missingCount, 3);
  const empty = result.hidden.find((item) => item.recipeId === 'r_empty');
  assert.equal(empty.noIngredients, true);
});

test('R4 staple exemption makes a recipe complete even with a null amount', () => {
  const model = baseModel();
  model.recipes.push(recipe('r_staple', '只用常备', [ingredient('葱', '根', 5)]));
  const result = match.classify(model);
  assert.ok(result.complete.some((item) => item.recipeId === 'r_staple'));
});

test('R4 random recommendation only from complete and swap excludes current when >=2', () => {
  const model = baseModel();
  model.recipes.push(recipe('r_staple', '只用常备', [ingredient('葱', '根', 5)]));
  const first = match.pickRecommendation(model, { rng: () => 0 });
  assert.equal(first.recipeId, 'r_complete');
  const swapped = match.pickRecommendation(model, { excludeId: 'r_complete', rng: () => 0 });
  assert.notEqual(swapped.recipeId, 'r_complete');
  assert.equal(swapped.recipeId, 'r_staple');
  const onlyOne = match.pickRecommendation(model, { excludeId: 'r_staple', rng: () => 0 });
  assert.equal(onlyOne.recipeId, 'r_complete');

  const empty = modelWith({ recipes: [recipe('r_hidden', '三缺菜', [ingredient('糖', '克', 1), ingredient('醋', '克', 1), ingredient('盐', '克', 1)])] });
  assert.equal(match.pickRecommendation(empty), null);
});

test('R5 preview and min-deduction: 1 egg for recipe needing 2 saves, deducts to 0 and reports shortage 1', () => {
  const model = baseModel();
  model.recipes.find((item) => item.id === 'r_partial1').kcalPer100g = 150000;
  const preview = batches.previewBatch(model, 'r_partial1', { now: new Date(2026, 11, 22, 18, 30, 0) });
  assert.equal(preview.ok, true);
  const egg = preview.rows.find((row) => row.name === '鸡蛋');
  assert.equal(egg.demand, 2000);
  assert.equal(egg.actual, 1000);
  assert.equal(egg.stockBefore, 1000);
  assert.equal(egg.stockAfter, 0);
  assert.equal(egg.shortage, 1000);
  assert.equal(egg.status, 'shortage');
  assert.match(preview.shortageMessage, /缺 1 个/);
  assert.match(preview.shortageMessage, /鸡蛋/);

  const created = batches.createBatch(model, 'r_partial1', { now: new Date(2026, 11, 22, 18, 30, 0) });
  assert.equal(created.ok, true);
  assert.equal(model.pantry.find((item) => item.id === 'p_egg').amount, 0);
  assert.equal(model.pantry.find((item) => item.id === 'p_tomato').amount, 0);
  assert.equal(model.pantry.find((item) => item.id === 'p_scallion').amount, null);
  const batch = created.batch;
  assert.equal(batch.recipeId, 'r_partial1');
  assert.equal(batch.recipeName, '番茄炒蛋');
  assert.equal(batch.date, '2026-12-22');
  assert.match(batch.cookedAt, /^2026-12-22T18:30:00[+-]\d{2}:\d{2}$/);
  assert.equal(batch.kcalPer100g, 150000);
  assert.deepEqual(batch.requirements.map((item) => [item.name, item.unit, item.amount]), [
    ['番茄', '克', 200000], ['鸡蛋', '个', 2000], ['葱', '根', 1000]
  ]);
  const eggDeduction = batch.deductions.find((item) => item.name === '鸡蛋');
  assert.equal(eggDeduction.actual, 1000);
  assert.equal(eggDeduction.demand, 2000);
  assert.equal(eggDeduction.stockBefore, 1000);
  assert.equal(eggDeduction.stockAfter, 0);
  const scallionDeduction = batch.deductions.find((item) => item.name === '葱');
  assert.equal(scallionDeduction.actual, 0);
  assert.ok(model.pantry.every((item) => item.amount === null || item.amount >= 0));
});

test('R5 missing and unit-inconsistent ingredients deduct 0 without negative stock', () => {
  const model = baseModel();
  const missingRecipe = recipe('r_missing', '缺料菜', [ingredient('豆腐', '块', 1), ingredient('鸡蛋', '克', 100)]);
  const created = batches.createBatch(model, missingRecipe);
  assert.equal(created.ok, true);
  assert.equal(model.pantry.some((item) => item.name === '豆腐'), false);
  const tofu = created.batch.deductions.find((item) => item.name === '豆腐');
  const egg = created.batch.deductions.find((item) => item.name === '鸡蛋');
  assert.equal(tofu.actual, 0);
  assert.equal(tofu.demand, 1000);
  assert.equal(egg.actual, 0);
  assert.equal(egg.demand, 100000);
  assert.equal(model.pantry.find((item) => item.name === '鸡蛋').amount, 1000);
  assert.ok(model.pantry.every((item) => item.amount === null || item.amount >= 0));
  assert.match(created.shortageMessage, /单位不一致/);
});

test('R5 same day same recipe creates separate batches and deducts each once', () => {
  const model = modelWith({
    pantry: [{ id: 'p_tomato', name: '番茄', unit: '克', amount: 500000, staple: false }],
    recipes: [recipe('r_simple', '番茄沙拉', [ingredient('番茄', '克', 100)])]
  });
  const first = batches.createBatch(model, 'r_simple', { now: new Date(2026, 11, 22, 10, 0, 0) });
  const second = batches.createBatch(model, 'r_simple', { now: new Date(2026, 11, 22, 18, 0, 0) });
  assert.equal(first.ok && second.ok, true);
  assert.notEqual(first.batch.id, second.batch.id);
  assert.equal(model.batches.length, 2);
  assert.equal(model.pantry[0].amount, 300000);
  assert.equal(first.batch.date, second.batch.date);
});

test('R5 batch snapshots are immutable; only date and cover can change; cover replacement cleans old photo', async () => {
  const model = baseModel();
  const created = batches.createBatch(model, 'r_complete', { now: new Date(2026, 11, 22, 12, 0, 0) });
  const batch = created.batch;
  const originalRequirements = JSON.stringify(batch.requirements);
  const originalDeductions = JSON.stringify(batch.deductions);

  const updated = batches.updateBatch(model, batch.id, { date: '2026-12-20' });
  assert.equal(updated.ok, true);
  assert.equal(batch.date, '2026-12-20');
  assert.equal(JSON.stringify(batch.requirements), originalRequirements);
  assert.equal(JSON.stringify(batch.deductions), originalDeductions);

  const blocked = batches.updateBatch(model, batch.id, { requirements: [{ name: '番茄', unit: '克', amount: 1 }] });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'IMMUTABLE_FIELD');
  assert.equal(JSON.stringify(batch.requirements), originalRequirements);
  assert.equal(batches.updateBatchDate(model, batch.id, '2026-13-40').ok, false);

  const removed = [];
  const files = { removePhoto: async (id) => { removed.push(id); } };
  let result = await batches.replaceCover(model, batch.id, 'photo-1', files);
  assert.equal(result.ok, true);
  assert.equal(batch.coverPhotoId, 'photo-1');
  assert.equal(removed.length, 0);
  result = await batches.replaceCover(model, batch.id, 'photo-2', files);
  assert.equal(result.ok, true);
  assert.equal(batch.coverPhotoId, 'photo-2');
  assert.deepEqual(removed, ['photo-1']);
  result = await batches.replaceCover(model, batch.id, 'photo-2', files);
  assert.deepEqual(removed, ['photo-1']);
  result = await batches.replaceCover(model, batch.id, null, files);
  assert.equal(batch.coverPhotoId, null);
  assert.deepEqual(removed, ['photo-1', 'photo-2']);
});

test('R7 delete restores actual deduction snapshot, keeps servings independent and kcal unchanged', () => {
  const model = modelWith({
    pantry: [{ id: 'p_tomato', name: '番茄', unit: '克', amount: 500000, staple: false }],
    recipes: [recipe('r_simple', '番茄沙拉', [ingredient('番茄', '克', 100)])],
    servings: []
  });
  const created = batches.createBatch(model, 'r_simple', { now: new Date(2026, 11, 22, 10, 0, 0), coverPhotoId: 'photo-cover' });
  assert.equal(model.pantry[0].amount, 400000);
  model.servings.push(
    { id: 'sv_1', batchId: created.batch.id, recipeName: '番茄沙拉', date: '2026-12-22', weight: 200000, kcal: 300000, source: 'weight' },
    { id: 'sv_2', batchId: created.batch.id, recipeName: '', date: '2026-12-22', weight: null, kcal: 400000, source: 'manual' }
  );
  // Raise current recipe demand after the batch; restore must still use the actual snapshot (100g).
  model.recipes[0].ingredients[0].amount = decimal.parse('300');
  const plan = batches.buildDeletePlan(model, created.batch.id);
  assert.equal(plan.ok, true);
  assert.equal(plan.servingsCount, 2);
  assert.equal(plan.items[0].actual, 100000);
  assert.equal(plan.items[0].needsTarget, false);

  const deleted = batches.deleteBatch(model, created.batch.id);
  assert.equal(deleted.ok, true);
  assert.equal(model.batches.length, 0);
  assert.equal(model.pantry[0].amount, 500000);
  assert.equal(deleted.retainedServings, 2);
  assert.equal(deleted.coverPhotoId, 'photo-cover');
  assert.equal(model.servings.length, 2);
  assert.ok(model.servings.every((serving) => serving.batchId === null));
  assert.ok(model.servings.every((serving) => serving.recipeName === '番茄沙拉'));
  assert.equal(model.servings[0].kcal, 300000);
  assert.equal(model.servings[1].kcal, 400000);

  const second = batches.deleteBatch(model, created.batch.id);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'NOT_FOUND');
  assert.equal(model.pantry[0].amount, 500000);
});

test('R7 renamed/deleted original pantry requires same-unit target, no conversion and no silent creation', () => {
  const model = modelWith({
    pantry: [{ id: 'p_egg', name: '鸡蛋', unit: '个', amount: 2000, staple: false }],
    recipes: [recipe('r_egg', '水煮蛋', [ingredient('鸡蛋', '个', 1)])]
  });
  const created = batches.createBatch(model, 'r_egg');
  const batchId = created.batch.id;
  assert.equal(model.pantry[0].amount, 1000);
  model.pantry[0].name = '土鸡蛋';
  model.pantry.push(
    { id: 'p_duck', name: '鸭蛋', unit: '个', amount: 500, staple: false },
    { id: 'p_tomato', name: '番茄', unit: '克', amount: 10000, staple: false }
  );
  const key = '鸡蛋\u0000个';
  const plan = batches.buildDeletePlan(model, batchId);
  assert.equal(plan.needsTargets.length, 1);
  assert.equal(plan.needsTargets[0].key, key);
  assert.deepEqual(plan.needsTargets[0].candidates.map((item) => item.id).sort(), ['p_duck', 'p_egg']);

  let result = batches.deleteBatch(model, batchId, { targets: {} });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'TARGET_REQUIRED');
  assert.equal(model.batches.length, 1);
  assert.equal(model.pantry.find((item) => item.id === 'p_egg').amount, 1000);

  result = batches.deleteBatch(model, batchId, { targets: { [key]: 'p_tomato' } });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'TARGET_REQUIRED');
  assert.equal(model.batches.length, 1);

  result = batches.deleteBatch(model, batchId, { targets: { [key]: 'p_egg' } });
  assert.equal(result.ok, true);
  assert.equal(model.batches.length, 0);
  assert.equal(model.pantry.find((item) => item.id === 'p_egg').amount, 2000);
  assert.equal(model.pantry.find((item) => item.id === 'p_duck').amount, 500);
  assert.equal(model.pantry.some((item) => item.name === '鸡蛋'), false);
});

test('R7 deleting batch cover only cleans the photo once and is idempotent', async () => {
  const model = baseModel();
  const created = batches.createBatch(model, 'r_complete', { coverPhotoId: 'cover-1' });
  const removed = [];
  const files = { removePhoto: async (id) => { removed.push(id); } };
  const first = await batches.deleteBatchWithCover(model, created.batch.id, {}, files);
  assert.equal(first.ok, true);
  assert.equal(first.coverRemoved, true);
  assert.deepEqual(removed, ['cover-1']);
  const second = await batches.deleteBatchWithCover(model, created.batch.id, {}, files);
  assert.equal(second.ok, false);
  assert.equal(second.code, 'NOT_FOUND');
  assert.deepEqual(removed, ['cover-1']);
});
