import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const decimal = require('../js/core/decimal.js');
const store = require('../js/core/store.js');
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

test('AC-01 pantry add/edit/zero/staple/unit/custom/persistence', () => {
  const model = emptyModel();
  let result = pantry.upsert(model, { name: ' 鸡蛋 ', amountText: '6', unit: '个' });
  assert.equal(result.ok, true);
  assert.equal(result.item.name, '鸡蛋');
  assert.equal(result.item.amount, decimal.parse('6'));
  assert.equal(result.item.staple, false);

  result = pantry.upsert(model, { name: '番茄', amountText: '300', unit: '克' });
  assert.equal(result.ok, true);
  result = pantry.upsert(model, { name: '盐', amountText: '0', unit: '克' });
  assert.equal(result.ok, true);
  assert.equal(result.item.amount, 0);
  result = pantry.upsert(model, { name: '葱', unit: '根', staple: true, amountText: '' });
  assert.equal(result.ok, true);
  assert.equal(result.item.amount, null);
  assert.equal(result.item.staple, true);
  result = pantry.upsert(model, { name: '花椒', unit: '袋', amountText: '1' });
  assert.equal(result.ok, true);
  assert.equal(result.item.unit, '袋');
  assert.ok(pantry.listUnits(model).includes('袋'));
  assert.ok(pantry.listUnits(model).includes('包'));

  const egg = model.pantry.find((item) => item.name === '鸡蛋');
  result = pantry.upsert(model, { name: '鸡蛋', amountText: '4', unit: '个' }, egg.id);
  assert.equal(result.ok, true);
  assert.equal(egg.amount, decimal.parse('4'));

  const tomato = model.pantry.find((item) => item.name === '番茄');
  result = pantry.upsert(model, { name: '番茄', amountText: '300', unit: '份' }, tomato.id);
  assert.equal(result.ok, true);
  assert.equal(tomato.unit, '份');

  const memory = new Map();
  const storage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, value); }
  };
  store.replace(model, storage);
  const reloaded = store.load(storage);
  assert.equal(reloaded.pantry.find((item) => item.name === '鸡蛋').amount, 4000);
  assert.equal(reloaded.pantry.find((item) => item.name === '葱').staple, true);
  assert.equal(reloaded.pantry.find((item) => item.name === '葱').amount, null);
  assert.equal(reloaded.pantry.find((item) => item.name === '番茄').unit, '份');
});

test('R2 pantry rejects invalid amounts and missing staple rules', () => {
  const model = emptyModel();
  for (const amountText of ['-1', '-0.001', 'abc', '1.2345', '1e3', 'NaN']) {
    const result = pantry.upsert(model, { name: '测试', unit: '克', amountText });
    assert.equal(result.ok, false, amountText);
    assert.equal(result.code, 'AMOUNT_INVALID', amountText);
  }
  assert.equal(pantry.upsert(model, { name: '测试', unit: '克', amountText: '' }).ok, false);
  assert.equal(pantry.upsert(model, { name: '', unit: '克', amountText: '1' }).code, 'NAME_REQUIRED');
  assert.equal(pantry.upsert(model, { name: '测试', unit: '', amountText: '1' }).code, 'UNIT_REQUIRED');
  const defaultUnit = pantry.upsert(model, { name: '默认单位', amountText: '1' });
  assert.equal(defaultUnit.ok, true);
  assert.equal(defaultUnit.item.unit, '克');
  const noStapleAmount = pantry.upsert(model, { name: '常备关闭', unit: '克', amountText: '', staple: false });
  assert.equal(noStapleAmount.ok, false);
});

test('P01 P02 P03 P08 pantry unit conflict, staple, autocomplete and rename/delete references', () => {
  const model = emptyModel();
  pantry.upsert(model, { name: '鸡蛋', unit: '个', amountText: '6' });
  const conflict = pantry.upsert(model, { name: '鸡蛋', unit: '克', amountText: '4' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 'UNIT_CONFLICT');
  assert.match(conflict.error, /单位冲突/);
  assert.equal(model.pantry.length, 1);
  assert.equal(model.pantry[0].unit, '个');
  const duplicate = pantry.upsert(model, { name: '鸡蛋', unit: '个', amountText: '4' });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.code, 'DUPLICATE');

  const Egg = pantry.upsert(model, { name: 'Egg', unit: '个', amountText: '1' });
  assert.equal(Egg.ok, true);
  const lower = pantry.upsert(model, { name: 'egg', unit: '个', amountText: '1' });
  assert.equal(lower.ok, true);
  assert.equal(model.pantry.length, 3);

  const recipeResult = recipes.upsert(model, {
    name: '番茄炒蛋',
    ingredients: [
      { name: '鸡蛋', amountText: '2', unit: '个' },
      { name: '番茄', amountText: '200', unit: '克' }
    ]
  });
  assert.equal(recipeResult.ok, true);
  const used = pantry.usedByRecipes(model, '鸡蛋', '个');
  assert.equal(used.length, 1);
  assert.equal(used[0].name, '番茄炒蛋');

  const recipeOnlyConflict = pantry.upsert(model, { name: '番茄', unit: '个', amountText: '1' });
  assert.equal(recipeOnlyConflict.ok, false);
  assert.equal(recipeOnlyConflict.code, 'UNIT_CONFLICT');

  const egg = model.pantry.find((item) => item.name === '鸡蛋');
  const renamed = pantry.upsert(model, { name: '土鸡蛋', unit: '个', amountText: '6' }, egg.id);
  assert.equal(renamed.ok, true);
  assert.equal(renamed.updatedRecipes, 1);
  assert.ok(recipeResult.item.ingredients.some((item) => item.name === '土鸡蛋' && item.unit === '个'));
  assert.equal(pantry.usedByRecipes(model, '鸡蛋', '个').length, 0);

  const removed = pantry.remove(model, egg.id);
  assert.equal(removed.ok, true);
  assert.equal(removed.used.length, 1);
  assert.ok(recipeResult.item.ingredients.some((item) => item.name === '土鸡蛋'));
  assert.deepEqual(pantry.listNames(model), ['Egg', 'egg']);
});

test('AC-02 P04 P05 P06 recipe validation, details, name-only search and snapshot-preserving delete', () => {
  const model = emptyModel();
  assert.equal(recipes.validateInput({ name: '', ingredients: [{ name: '蛋', amountText: '1', unit: '个' }] }).code, 'NAME_REQUIRED');
  assert.equal(recipes.validateInput({ name: '菜' }).code, 'INGREDIENTS_REQUIRED');
  assert.equal(recipes.validateInput({ name: '菜', ingredients: [{ name: '', amountText: '1', unit: '克' }] }).error, '第 1 行请填写原料名称');
  assert.equal(recipes.validateInput({ name: '菜', ingredients: [{ name: '蛋', amountText: '', unit: '个' }] }).error, '第 1 行请填写用量');
  assert.equal(recipes.validateInput({ name: '菜', ingredients: [{ name: '蛋', amountText: '1', unit: '' }] }).error, '第 1 行请填写单位');
  assert.equal(recipes.validateInput({ name: '菜', ingredients: [{ name: '蛋', amountText: '0', unit: '个' }] }).ok, false);
  assert.equal(recipes.validateInput({ name: '菜', ingredients: [{ name: '蛋', amountText: '-1', unit: '个' }] }).ok, false);
  assert.equal(recipes.validateInput({
    name: '菜',
    ingredients: [
      { name: '蛋', amountText: '1', unit: '个' },
      { name: '蛋', amountText: '2', unit: '个' }
    ]
  }).code, 'INGREDIENT_DUPLICATE');

  const created = recipes.upsert(model, {
    name: '番茄炒蛋',
    ingredients: [
      { name: '番茄', amountText: '200', unit: '克' },
      { name: '鸡蛋', amountText: '2', unit: '个' }
    ],
    kcalText: '',
    price: '',
    rating: ''
  });
  assert.equal(created.ok, true);
  const recipe = created.item;
  assert.equal(recipe.kcalPer100g, null);
  assert.equal(recipes.kcalText(recipe), '未填 kcal');
  assert.equal(recipe.price, 0);
  assert.equal(recipe.rating, null);
  assert.equal(recipe.ingredients[0].amount, 200000);
  assert.equal(recipe.ingredients[1].name, '鸡蛋');
  assert.equal(recipe.ingredients[1].unit, '个');
  assert.equal(recipe.id.startsWith('r-'), true);
  assert.equal(Object.hasOwn(recipe, 'stockId'), false);

  const second = recipes.upsert(model, {
    name: '香菇滑鸡',
    ingredients: [{ name: '鸡肉', amountText: '150', unit: '克' }],
    kcalText: '150',
    category: 'light',
    price: '22',
    rating: '4.6'
  });
  assert.equal(second.ok, true);
  assert.equal(second.item.kcalPer100g, 150000);
  assert.equal(recipes.kcalText(second.item), '150 kcal/100g');
  assert.equal(recipes.validateInput({ name: '坏热量', ingredients: [{ name: '菜', amountText: '1', unit: '克' }], kcalText: '-1' }).code, 'KCAL_INVALID');
  assert.equal(recipes.validateInput({ name: '坏热量', ingredients: [{ name: '菜', amountText: '1', unit: '克' }], kcalText: 'abc' }).code, 'KCAL_INVALID');

  assert.deepEqual(recipes.searchByName(model, '番茄').map((item) => item.name), ['番茄炒蛋']);
  assert.deepEqual(recipes.searchByName(model, ' 番茄 ').map((item) => item.name), ['番茄炒蛋']);
  assert.deepEqual(recipes.searchByName(model, '鸡蛋'), []);
  assert.deepEqual(recipes.searchByName(model, '鸡').map((item) => item.name), ['香菇滑鸡']);
  assert.deepEqual(recipes.searchByName(model, '热炒'), []);
  assert.deepEqual(recipes.searchByName(model, '轻食'), []);
  assert.deepEqual(recipes.searchByName(model, '不存在'), []);
  assert.equal(recipes.searchByName(model, '').length, 2);

  const detail = recipes.detailView(second.item);
  assert.equal(detail.kcalText, '150 kcal/100g');
  assert.equal(detail.ingredientCount, 1);
  assert.equal(detail.ingredients[0].amountText, '150 克');

  model.prefs.favorites.push(second.item.id);
  model.prefs.cart[second.item.id] = 2;
  model.batches.push({
    id: 'b1', recipeId: second.item.id, recipeName: '香菇滑鸡', date: '2026-12-22', cookedAt: '2026-12-22T18:00:00+08:00',
    requirements: [{ name: '鸡肉', unit: '克', amount: 150000 }], deductions: [], kcalPer100g: 150000, coverPhotoId: null
  });
  model.servings.push({ id: 's1', batchId: 'b1', recipeName: '香菇滑鸡', date: '2026-12-22', weight: null, kcal: null, source: 'unfilled' });
  model.shopping.push({ id: 'sh1', name: '鸡肉', unit: '克', amount: 150000, sources: ['香菇滑鸡'], checked: false, manual: false, invalid: false, invalidReason: null });
  const deleted = recipes.remove(model, second.item.id);
  assert.equal(deleted.ok, true);
  assert.equal(model.recipes.some((item) => item.id === second.item.id), false);
  assert.equal(model.batches[0].recipeId, null);
  assert.equal(model.batches[0].recipeName, '香菇滑鸡');
  assert.equal(model.servings[0].recipeName, '香菇滑鸡');
  assert.equal(model.shopping[0].sources[0], '香菇滑鸡');
  assert.equal(model.prefs.favorites.includes(second.item.id), false);
  assert.equal(model.prefs.recipeOrder.includes(second.item.id), false);
  assert.equal(Object.hasOwn(model.prefs.cart, second.item.id), false);
});

test('assets remain byte-identical to source-review baseline', () => {
  const baselineDir = join(root, 'source-review', '小菜园', 'assets');
  const appDir = join(root, 'assets');
  const baselineFiles = readdirSync(baselineDir).filter((name) => name.endsWith('.png')).sort();
  const appFiles = readdirSync(appDir).filter((name) => name.endsWith('.png')).sort();
  assert.equal(baselineFiles.length, 16);
  assert.deepEqual(appFiles, baselineFiles);
  const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
  for (const name of baselineFiles) {
    assert.equal(hash(join(appDir, name)), hash(join(baselineDir, name)), name);
  }
});

test('新菜必须点选库存，整单校验，首次做饭只扣超出预扣的量', () => {
  const model = emptyModel();
  const egg = pantry.upsert(model,{name:'鸡蛋',unit:'个',amountText:'8'}).item;
  const row = {stockId:egg.id,name:'鸡蛋',unit:'个',amountText:'2'};
  const create = (...ingredients) => recipes.saveFromGarden(model,{name:'煎蛋',ingredients});
  for (const change of [{stockId:''},{name:'鸡'},{name:'龙蛋'},{unit:'克'},{amountText:'0'},{amountText:'9'}]) {
    assert.equal(create({...row,...change}).ok,false);
  }
  assert.equal(create(row,row).ok,false);
  assert.equal(create(row,{...row,name:'不存在'}).ok,false);
  assert.equal(egg.amount,8000);
  assert.equal(model.recipes.length,0);
  const {item} = create(row);
  assert.equal(egg.amount,6000);
  const next = store.normalize(model);
  recipes.updateDetails(next,item.id,{ingredients:[{name:'鸡蛋'}]});
  const cook = () => {
    next.prefs.cart = {[item.id]:1};
    const dishes = [{recipeId:item.id,ingredients:[{name:'鸡蛋',unit:'个',amount:3000}]}];
    assert.ok(require('../js/domain/intake.js').confirmDishes(next,{fromCart:true,dishes}).ok);
  };
  cook();
  assert.equal(next.pantry[0].amount,5000);
  cook();
  assert.equal(next.pantry[0].amount,2000);
});
