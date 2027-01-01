import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
resolve(import.meta.dirname, '..');
const decimal = require('../js/core/decimal.js');
const pantry = require('../js/domain/pantry.js');
const recipes = require('../js/domain/recipes.js');

function emptyModel() {
  return {
    version: 1,
    recipes: [],
    pantry: [],
    batches: [],
    servings: [],
    goal: { enabled: false, kcal: null },
    shopping: [],
    prefs: { favorites: [], recipeOrder: [], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } }
  };
}

function dishWith(model, rows) {
  const result = recipes.saveFromGarden(model, { name: '香菇饭', ingredients: rows });
  assert.equal(result.ok, true, result.error);
  return result.item;
}

test('1.1.5 detail editor keeps typed amounts, keeps old ones and takes new ingredients out of the garden', () => {
  const model = emptyModel();
  const mushroom = pantry.upsert(model, { name: '香菇', amountText: '80', unit: '克' }).item;
  const egg = pantry.upsert(model, { name: '鸡蛋', amountText: '8', unit: '个' }).item;
  const salt = pantry.upsert(model, { name: '盐', amountText: '5', unit: '克', staple: true }).item;
  const dish = dishWith(model, [{ stockId: mushroom.id, name: '香菇', unit: '克', amountText: '5' }]);
  assert.equal(mushroom.amount, decimal.parse('75'));

  // Changing a known amount never takes the stock twice.
  const changed = recipes.updateDetails(model, dish.id, { ingredients: [{ name: '香菇', unit: '克', amountText: '8' }] });
  assert.equal(changed.ok, true, changed.error);
  assert.deepEqual(dish.ingredients, [{ name: '香菇', unit: '克', amount: decimal.parse('8') }]);
  assert.equal(mushroom.amount, decimal.parse('75'));

  // A name only row keeps the stored amount and unit.
  const kept = recipes.updateDetails(model, dish.id, { ingredients: [{ name: '香菇' }] });
  assert.equal(kept.ok, true, kept.error);
  assert.deepEqual(dish.ingredients, [{ name: '香菇', unit: '克', amount: decimal.parse('8') }]);

  // A brand new ingredient takes its amount out of the garden right away.
  const added = recipes.updateDetails(model, dish.id, {
    ingredients: [{ name: '香菇', unit: '克', amountText: '8' }, { name: '鸡蛋', unit: '个', amountText: '2' }]
  });
  assert.equal(added.ok, true, added.error);
  assert.equal(egg.amount, decimal.parse('6'));
  assert.deepEqual(dish.prepaid, [{ name: '香菇', unit: '克', amount: decimal.parse('5') }, { name: '鸡蛋', unit: '个', amount: decimal.parse('2') }]);

  // Staple ingredients are never taken out of the garden.
  const staple = recipes.updateDetails(model, dish.id, {
    ingredients: [{ name: '香菇', unit: '克', amountText: '8' }, { name: '鸡蛋', unit: '个', amountText: '2' }, { name: '盐', unit: '克', amountText: '1' }]
  });
  assert.equal(staple.ok, true, staple.error);
  assert.equal(salt.amount, decimal.parse('5'));

  // Not enough stock blocks the save and keeps the garden untouched.
  const poor = pantry.upsert(model, { name: '牛肉', amountText: '5', unit: '克' }).item;
  const failed = recipes.updateDetails(model, dish.id, {
    ingredients: [{ name: '香菇', unit: '克', amountText: '8' }, { name: '牛肉', unit: '克', amountText: '100' }]
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, '牛肉库存不足，请减少用量');
  assert.equal(poor.amount, decimal.parse('5'));
  assert.equal(dish.ingredients.length, 3);
});

test('1.1.5 detail editor never duplicates a deduction for the same ingredient', () => {
  const model = emptyModel();
  const mushroom = pantry.upsert(model, { name: '香菇', amountText: '80', unit: '克' }).item;
  const dish = dishWith(model, [{ stockId: mushroom.id, name: '香菇', unit: '克', amountText: '5' }]);
  assert.equal(mushroom.amount, decimal.parse('75'));

  // Removing and adding the ingredient again keeps the first deduction.
  const removed = recipes.updateDetails(model, dish.id, { ingredients: [] });
  assert.equal(removed.ok, true, removed.error);
  const readded = recipes.updateDetails(model, dish.id, { ingredients: [{ name: '香菇', unit: '克', amountText: '5' }] });
  assert.equal(readded.ok, true, readded.error);
  assert.equal(mushroom.amount, decimal.parse('75'));
});
