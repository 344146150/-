import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const decimal = require('../js/core/decimal.js');
const store = require('../js/core/store.js');
const intake = require('../js/domain/intake.js');

const PER100 = 150000; // 150 kcal/100g
const TOMATO = { name: '番茄', unit: '克', amount: 200000 }; // 200 克

function cookModel() {
  return {
    version: 2,
    recipes: [{
      id: 'r1',
      name: '番茄炒蛋',
      ingredients: [{ name: '番茄', unit: '克', amount: 200000 }],
      steps: [],
      summary: '番茄',
      kcalPer100g: PER100,
      category: 'hot',
      price: 0,
      rating: null,
      portion: null,
      art: 'stirfry'
    }],
    pantry: [{ id: 'p1', name: '番茄', unit: '克', amount: 1000000, staple: false }],
    batches: [],
    meals: [],
    servings: [],
    goal: { enabled: false, kcal: null },
    shopping: [],
    prefs: {
      favorites: [],
      recipeOrder: ['r1'],
      cart: { r1: 1 },
      cookDraft: {},
      unitWeights: {},
      plans: [],
      checks: { favorites: [], cartPrepared: [], me: [] },
      ui: { defaultUnit: '克' }
    }
  };
}

test('v115 calculate 传了本次总重就按总重算热量，不传就按各原材料克重求和', () => {
  const model = cookModel();
  const recipe = model.recipes[0];
  const rows = [{ name: '番茄', unit: '克', amount: 200000 }];
  // 200 克 × 150 kcal/100g = 300 kcal
  assert.equal(intake.calculate(model, recipe, rows), 300000);
  // 300 克 × 150 kcal/100g = 450 kcal
  assert.equal(intake.calculate(model, recipe, rows, decimal.parse('300')), 450000);
  // 总重比原材料之和小时同样以总重为准
  assert.equal(intake.calculate(model, recipe, rows, decimal.parse('100')), 150000);
  // 总重可以独立于各原材料用量，食材用量只用于扣库存
  assert.equal(intake.calculate(model, recipe, [{ name: '番茄', unit: '克', amount: null }], decimal.parse('300')), 450000);
});

test('v115 总重为空、0 或非法时回退到原材料克重算法', () => {
  const model = cookModel();
  const recipe = model.recipes[0];
  const rows = [{ name: '番茄', unit: '克', amount: 200000 }];
  const expected = 300000;
  assert.equal(intake.calculate(model, recipe, rows, null), expected);
  assert.equal(intake.calculate(model, recipe, rows, undefined), expected);
  assert.equal(intake.calculate(model, recipe, rows, 0), expected);
  assert.equal(intake.calculate(model, recipe, rows, -300000), expected);
  assert.equal(intake.calculate(model, recipe, rows, 1.5), expected);
  assert.equal(intake.calculate(model, recipe, rows, '300'), expected);
  assert.equal(intake.calculate(model, recipe, rows, Number.NaN), expected);
  // 不传总重时的原有校验保持不变
  assert.equal(intake.calculate(model, recipe, []), null);
  assert.equal(intake.calculate(model, recipe, [{ name: '盐', unit: '勺', amount: 1000 }]), null);
});

test('v115 estimate 不受本次总重影响', () => {
  const model = cookModel();
  model.recipes[0].portion = 200000;
  assert.equal(intake.estimate(model, model.recipes[0]), 300000);
});

test('v115 confirmDishes 带上 grams 时写入的热量按总重计算，食材用量仍然扣库存', () => {
  const model = cookModel();
  const result = intake.confirmDishes(model, {
    fromCart: true,
    dishes: [{ recipeId: 'r1', ingredients: [{ name: '番茄', unit: '克', amount: 200000 }], grams: decimal.parse('300') }]
  });
  assert.equal(result.ok, true);
  assert.equal(result.logs[0].kcal, 450000);
  assert.equal(model.meals[0].kcal, 450000);
  assert.equal(model.meals[0].recipeName, '番茄炒蛋');
  assert.equal(model.pantry[0].amount, 800000);
});

test('v115 confirmDishes 不带 grams 时仍然按各原材料克重计算', () => {
  const model = cookModel();
  const result = intake.confirmDishes(model, {
    fromCart: true,
    dishes: [{ recipeId: 'r1', ingredients: [{ name: '番茄', unit: '克', amount: 200000 }] }]
  });
  assert.equal(result.ok, true);
  assert.equal(result.logs[0].kcal, 300000);
  assert.equal(model.meals[0].kcal, 300000);
});

test('v115 normalizeCookDraft 保留 grams/gramsOn，缺省是 grams:null、gramsOn:false', () => {
  const base = {
    version: 2,
    recipes: [{ id: 'r1', name: '番茄炒蛋', ingredients: [], steps: [], summary: '', kcalPer100g: null, category: 'hot', price: 0, rating: null }],
    prefs: { cookDraft: {} }
  };
  const kept = store.normalize({ ...base, prefs: { cookDraft: { r1: { checked: true, grams: 300000, gramsOn: true, ingredients: [] } } } });
  assert.equal(kept.prefs.cookDraft.r1.grams, 300000);
  assert.equal(kept.prefs.cookDraft.r1.gramsOn, true);

  const empty = store.normalize({ ...base, prefs: { cookDraft: { r1: { checked: false, ingredients: [] } } } });
  assert.equal(empty.prefs.cookDraft.r1.grams, null);
  assert.equal(empty.prefs.cookDraft.r1.gramsOn, false);

  const bad = store.normalize({ ...base, prefs: { cookDraft: { r1: { grams: -1, gramsOn: 'yes' } } } });
  assert.equal(bad.prefs.cookDraft.r1.grams, null);
  assert.equal(bad.prefs.cookDraft.r1.gramsOn, true);
});
