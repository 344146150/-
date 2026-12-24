import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const decimal = require('../js/core/decimal.js');
const shopping = require('../js/domain/shopping.js');

function emptyModel(overrides = {}) {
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

function seedModel() {
  return emptyModel({
    recipes: [
      {
        id: 'r_tomato_egg',
        name: '番茄炒蛋',
        ingredients: [
          { name: '番茄', unit: '克', amount: decimal.parse('200') },
          { name: '鸡蛋', unit: '个', amount: decimal.parse('2') },
          { name: '葱', unit: '根', amount: decimal.parse('1') }
        ],
        kcalPer100g: decimal.parse('150'),
        category: 'hot',
        price: 18,
        rating: 4.9,
        art: 'tomato'
      },
      {
        id: 'r_beef',
        name: '番茄牛腩',
        ingredients: [
          { name: '番茄', unit: '克', amount: decimal.parse('300') },
          { name: '鸡蛋', unit: '个', amount: decimal.parse('2') },
          { name: '牛肉', unit: '克', amount: decimal.parse('200') }
        ],
        kcalPer100g: decimal.parse('180'),
        category: 'hot',
        price: 32,
        rating: 4.8,
        art: 'stirfry'
      }
    ],
    pantry: [
      { id: 'p_tomato', name: '番茄', unit: '克', amount: decimal.parse('300'), staple: false },
      { id: 'p_egg', name: '鸡蛋', unit: '个', amount: decimal.parse('1'), staple: false },
      { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true },
      { id: 'p_salt', name: '盐', unit: '克', amount: decimal.parse('10'), staple: false }
    ]
  });
}

test('R8 multi-recipe merge by name+unit, deduct same-unit stock, hide covered and staple items', () => {
  const model = seedModel();
  const result = shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  assert.equal(result.ok, true);

  const eggs = model.shopping.find((item) => item.name === '鸡蛋' && item.unit === '个');
  assert.ok(eggs);
  assert.equal(eggs.amount, decimal.parse('3'));
  assert.deepEqual(eggs.sources, ['番茄炒蛋', '番茄牛腩']);
  assert.equal(eggs.checked, false);
  assert.equal(eggs.manual, false);
  assert.equal(eggs.invalid, false);

  const tomato = model.shopping.find((item) => item.name === '番茄' && item.unit === '克');
  assert.ok(tomato);
  assert.equal(tomato.amount, decimal.parse('200'));
  assert.equal(tomato.sources.length, 2);

  const beef = model.shopping.find((item) => item.name === '牛肉' && item.unit === '克');
  assert.ok(beef);
  assert.equal(beef.amount, decimal.parse('200'));
  assert.deepEqual(beef.sources, ['番茄牛腩']);

  assert.equal(model.shopping.some((item) => item.name === '葱'), false, 'staple must be excluded');
  assert.equal(model.shopping.some((item) => item.name === '盐'), false, 'surplus pantry item must not appear');
  assert.equal(result.addedCount, 3);
});

test('R8 stock enough removes the line; two recipes sharing tomato need 500 with stock 300 -> 200', () => {
  const model = seedModel();
  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  const tomato = model.shopping.find((item) => item.name === '番茄');
  assert.equal(tomato.amount, decimal.parse('200'));

  model.pantry.find((item) => item.name === '番茄').amount = decimal.parse('500');
  model.shopping = [];
  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  assert.equal(model.shopping.some((item) => item.name === '番茄'), false);

  model.pantry.find((item) => item.name === '番茄').amount = decimal.parse('700');
  model.shopping = [];
  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  assert.equal(model.shopping.some((item) => item.name === '番茄'), false);
});

test('R8 staple exemption requires exact same name+unit; staple is never listed', () => {
  const model = seedModel();
  const result = shopping.generate(model, ['r_tomato_egg']);
  assert.equal(model.shopping.some((item) => item.name === '葱'), false);
  assert.equal(result.exempted.some((item) => item.name === '葱'), true);

  model.pantry.find((item) => item.name === '葱').unit = '克';
  model.shopping = [];
  shopping.generate(model, ['r_tomato_egg']);
  const scallion = model.shopping.find((item) => item.name === '葱');
  assert.ok(scallion, 'same name with a different unit is not exempt');
  assert.equal(scallion.unit, '根');
  assert.equal(scallion.amount, decimal.parse('1'));
});

test('R8 unit mismatch is never converted; lists requirement with mismatch flag and pantry unit', () => {
  const model = emptyModel({
    recipes: [
      {
        id: 'r_milk',
        name: '牛奶炖蛋',
        ingredients: [
          { name: '牛奶', unit: '毫升', amount: decimal.parse('200') },
          { name: '鸡蛋', unit: '个', amount: decimal.parse('1') }
        ],
        kcalPer100g: null,
        category: 'soup',
        price: 12,
        rating: 4.6,
        art: 'soup'
      }
    ],
    pantry: [
      { id: 'p_milk', name: '牛奶', unit: '克', amount: decimal.parse('500'), staple: false },
      { id: 'p_egg', name: '鸡蛋', unit: '个', amount: decimal.parse('1'), staple: false },
      { id: 'p_eggs_other', name: '鸡蛋', unit: '盒', amount: decimal.parse('2'), staple: false }
    ]
  });
  const result = shopping.generate(model, ['r_milk']);
  assert.equal(result.ok, true);
  const milk = model.shopping.find((item) => item.name === '牛奶');
  assert.ok(milk);
  assert.equal(milk.unit, '毫升');
  assert.equal(milk.amount, decimal.parse('200'), 'must not convert grams to ml');
  assert.equal(milk.sources[0], '牛奶炖蛋');
  assert.equal(model.shopping.some((item) => item.name === '鸡蛋'), false, 'exact stock covers demand');
  assert.equal(result.unitMismatches.length, 1);
  assert.equal(result.unitMismatches[0].name, '牛奶');
  assert.equal(result.unitMismatches[0].pantryUnit, '克');
  const decorated = shopping.decorate(model).find((item) => item.name === '牛奶');
  assert.equal(decorated.unitMismatch, true);
  assert.equal(decorated.pantryUnit, '克');
});

test('R8 checked state persists across regenerating unchanged requirements', () => {
  const model = seedModel();
  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  const before = model.shopping.map((item) => ({ ...item }));
  const egg = model.shopping.find((item) => item.name === '鸡蛋');
  const checkResult = shopping.setChecked(model, egg.id, true);
  assert.equal(checkResult.ok, true);
  assert.equal(checkResult.item.checked, true);

  const regenerated = shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  assert.equal(regenerated.ok, true);
  assert.equal(regenerated.addedCount, 0);
  assert.equal(regenerated.invalidatedCount, 0);
  const eggAfter = model.shopping.find((item) => item.name === '鸡蛋');
  assert.equal(eggAfter.id, egg.id);
  assert.equal(eggAfter.checked, true);
  assert.equal(eggAfter.amount, decimal.parse('3'));
  assert.deepEqual(model.shopping.map((item) => item.id).sort(), before.map((item) => item.id).sort());
});

test('R8 regenerate marks changed and unneeded generated items invalid, keeps manual items intact', () => {
  const model = seedModel();
  model.recipes[0].ingredients.push({ name: '香菜', unit: '根', amount: decimal.parse('1') });
  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  const manual = shopping.addManual(model, { name: '纸巾', unit: '包', amountText: '2' });
  assert.equal(manual.ok, true);
  const manualId = manual.item.id;
  shopping.setChecked(model, manualId, true);

  const oldTomato = model.shopping.find((item) => item.name === '番茄');
  const oldEgg = model.shopping.find((item) => item.name === '鸡蛋');
  const oldCilantro = model.shopping.find((item) => item.name === '香菜');
  shopping.setChecked(model, oldEgg.id, true);

  // Stock change: tomato gap 200 -> 400; egg 3, beef 200 and cilantro 1 stay unchanged.
  model.pantry.find((item) => item.name === '番茄').amount = decimal.parse('100');
  const result = shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  assert.equal(result.ok, true);

  const oldTomatoAfter = model.shopping.find((item) => item.id === oldTomato.id);
  assert.equal(oldTomatoAfter.invalid, true);
  assert.match(oldTomatoAfter.invalidReason, /数量变化/);
  assert.deepEqual(result.invalidated.map((item) => item.id).sort(), [oldTomato.id].sort());

  const newTomato = model.shopping.find((item) => item.name === '番茄' && !item.invalid);
  assert.ok(newTomato);
  assert.notEqual(newTomato.id, oldTomato.id);
  assert.equal(newTomato.amount, decimal.parse('400'));
  assert.equal(newTomato.checked, false);

  const eggAfter = model.shopping.find((item) => item.name === '鸡蛋' && !item.invalid);
  assert.equal(eggAfter.id, oldEgg.id);
  assert.equal(eggAfter.checked, true);

  // Second regeneration drops the first recipe; cilantro is no longer needed and becomes invalid.
  shopping.generate(model, ['r_beef']);
  const cilantroAfter = model.shopping.find((item) => item.id === oldCilantro.id);
  assert.equal(cilantroAfter.invalid, true);
  assert.match(cilantroAfter.invalidReason, /不再需要/);

  const manualAfter = model.shopping.find((item) => item.id === manualId);
  assert.ok(manualAfter);
  assert.equal(manualAfter.manual, true);
  assert.equal(manualAfter.invalid, false);
  assert.equal(manualAfter.checked, true);
  assert.equal(manualAfter.amount, decimal.parse('2'));

  const summary = shopping.summary(model);
  assert.equal(summary.invalid, 4);
  assert.equal(summary.manual, 1);

  const cleared = shopping.clearInvalid(model);
  assert.equal(cleared.removed, 4);
  assert.equal(model.shopping.some((item) => item.invalid), false);
  assert.equal(model.shopping.some((item) => item.id === manualId), true);
});

test('R8 manual item sharing name+unit with a regenerated gap is preserved and not overwritten', () => {
  const model = seedModel();
  const manual = shopping.addManual(model, { name: '鸡蛋', unit: '个', amountText: '8' });
  assert.equal(manual.ok, true);
  shopping.setChecked(model, manual.item.id, true);

  shopping.generate(model, ['r_tomato_egg', 'r_beef']);
  const manualAfter = model.shopping.filter((item) => item.name === '鸡蛋' && !item.invalid);
  assert.equal(manualAfter.length, 1);
  assert.equal(manualAfter[0].id, manual.item.id);
  assert.equal(manualAfter[0].manual, true);
  assert.equal(manualAfter[0].amount, decimal.parse('8'));
  assert.equal(manualAfter[0].checked, true);

  shopping.generate(model, []);
  assert.equal(model.shopping.some((item) => item.id === manual.item.id && !item.invalid), true);
  assert.equal(shopping.addManual(model, { name: '鸡蛋', unit: '个', amountText: '1' }).code, 'DUPLICATE');
});

test('R8 add/edit/delete validation uses decimal thousandths and rejects negative/invalid amounts', () => {
  const model = seedModel();
  const manual = shopping.addManual(model, { name: ' 纸巾 ', amountText: '2.5' });
  assert.equal(manual.ok, true);
  assert.equal(manual.item.name, '纸巾');
  assert.equal(manual.item.unit, '克');
  assert.equal(manual.item.amount, 2500);
  assert.equal(manual.item.manual, true);

  assert.equal(shopping.addManual(model, { name: '', amountText: '1' }).code, 'NAME_REQUIRED');
  assert.equal(shopping.addManual(model, { name: '水', amountText: '' }).code, 'AMOUNT_REQUIRED');
  for (const bad of ['-1', '-0.001', 'abc', '1.2345', '1e3', 'NaN']) {
    assert.equal(shopping.updateAmount(model, manual.item.id, bad).ok, false, bad);
    assert.equal(shopping.addManual(model, { name: '坏数据', amountText: bad }).ok, false, bad);
  }
  assert.equal(shopping.updateAmount(model, manual.item.id, '0').ok, true);
  assert.equal(shopping.findItem(model, manual.item.id).amount, 0);
  assert.equal(shopping.updateAmount(model, manual.item.id, '3.125').ok, true);
  assert.equal(shopping.findItem(model, manual.item.id).amount, 3125);
  assert.equal(decimal.format(shopping.findItem(model, manual.item.id).amount), '3.125');

  assert.equal(shopping.toggleChecked(model, manual.item.id).item.checked, true);
  assert.equal(shopping.toggleChecked(model, manual.item.id).item.checked, false);

  const removed = shopping.removeItem(model, manual.item.id);
  assert.equal(removed.ok, true);
  assert.equal(model.shopping.length, 0);
  assert.equal(shopping.removeItem(model, manual.item.id).code, 'NOT_FOUND');
});

test('R8 names are trimmed only, never lowercased; identity does not rely on pantry ids', () => {
  const model = emptyModel({
    recipes: [
      {
        id: 'r_case',
        name: 'Case Dish',
        ingredients: [
          { name: 'Egg', unit: '个', amount: decimal.parse('2') },
          { name: 'egg', unit: '个', amount: decimal.parse('1') }
        ],
        kcalPer100g: null,
        category: 'hot',
        price: 0,
        rating: 4.8,
        art: 'stirfry'
      }
    ],
    pantry: [
      { id: 'unrelated_id_1', name: 'Egg', unit: '个', amount: decimal.parse('1'), staple: false },
      { id: 'unrelated_id_2', name: 'egg', unit: '个', amount: 0, staple: false }
    ]
  });
  shopping.generate(model, ['r_case']);
  assert.equal(model.shopping.length, 2);
  const upper = model.shopping.find((item) => item.name === 'Egg');
  const lower = model.shopping.find((item) => item.name === 'egg');
  assert.ok(upper);
  assert.ok(lower);
  assert.equal(upper.amount, decimal.parse('1'));
  assert.equal(lower.amount, decimal.parse('1'));

  model.pantry[0].id = 'different_id';
  assert.equal(shopping.addManual(model, { name: 'Egg', unit: '个', amountText: '1' }).code, 'DUPLICATE');
  assert.equal(shopping.addManual(model, { name: ' 牛奶 ', amountText: '2' }).ok, true);
  assert.equal(model.shopping.some((item) => item.name === 'Egg'), true);
  assert.equal(model.shopping.some((item) => item.name === '牛奶' && item.manual), true);
});

test('all 16 PNG assets remain byte-identical to source-review/小菜园/assets', () => {
  const assetDir = join(root, 'assets');
  const sourceDir = join(root, 'source-review', '小菜园', 'assets');
  const assets = readdirSync(assetDir).filter((name) => name.endsWith('.png')).sort();
  const sources = readdirSync(sourceDir).filter((name) => name.endsWith('.png')).sort();
  assert.equal(assets.length, 16);
  assert.deepEqual(assets, sources);
  for (const name of assets) {
    const actual = createHash('sha256').update(readFileSync(join(assetDir, name))).digest('hex');
    const expected = createHash('sha256').update(readFileSync(join(sourceDir, name))).digest('hex');
    assert.equal(actual, expected, name);
  }
});
