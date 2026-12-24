import test from 'node:test';
import assert from 'node:assert/strict';
import store from '../js/core/store.js';
import recipes from '../js/domain/recipes.js';
import intake from '../js/domain/intake.js';
import backup from '../js/domain/backup.js';
import shopping from '../js/domain/shopping.js';
import pantry from '../js/domain/pantry.js';

const row = (name, unit, amount) => ({name,unit,amount});
const egg = row('鸡蛋','个',2000);
const tomato = row('番茄','克',200000);
const request = {fromCart:true, dishes:[{recipeId:'d1',ingredients:[egg,tomato]}]};
function setup() {
  const model = store.seed();
  const result = recipes.updateDetails(model,'d1',{
    ingredients:[{name:'鸡蛋'},{name:'番茄'}],kcalText:'120',portionText:'250'
  });
  assert.ok(result.ok);
  model.prefs.cart.d1 = 1;
  model.pantry.push({id:'p1',...row('鸡蛋','个',4500),staple:false});
  return model;
}

test('names only, units, editable portions, missing kcal and custom weights', () => {
  const m = setup(), recipe = m.recipes[0];
  assert.deepEqual(recipe.ingredients.map(i=>i.amount), [0,0]);
  assert.equal(intake.estimate(m,recipe),300000);
  assert.equal(intake.calculate(m,recipe,[egg,tomato]),360000);
  assert.equal(intake.calculate(m,recipe,[row('番茄','斤',400),egg]),360000);
  assert.equal(intake.calculate(m,recipe,[]),null);
  assert.equal(intake.calculate(m,recipe,[row('盐','勺',1000)]),null);
  assert.equal(intake.calculate(m,recipe,[egg,row('盐','克',null)]),null);
  m.prefs.unitWeights['["鸡蛋","个"]'] = 55;
  assert.equal(intake.calculate(m,recipe,[egg]),132000);
  assert.equal(recipes.updateDetails(m,'d1',{portionText:'-3'}).ok,false);
  assert.equal(recipes.updateDetails(m,'d1',{ingredients:[{name:'盐'},{name:'盐'}]}).ok,false);
});

test('one meal aggregates across dishes and units, clamps shortages and never double charges', () => {
  const m = setup();
  m.prefs.cart.d2 = 1;
  const order = {fromCart:true,dishes:[...request.dishes,
    {recipeId:'d2',ingredients:[row('鸡蛋','克',150000),row('油','克',null)]}]};
  const result = intake.confirmDishes(m,order);
  assert.ok(result.ok);
  assert.equal(m.pantry[0].amount,0);
  assert.equal(result.warnings.length,1);
  assert.deepEqual(m.meals.map(i=>i.kcal),[360000,null]);
  assert.equal(intake.todayTotal(m),360000);
  assert.equal(intake.confirmDishes(m,order).ok,false);
  assert.equal(m.meals.length,2);
  assert.deepEqual(m.prefs.cart,{});
  assert.deepEqual(m.prefs.cookDraft,{});
});

test('invalid or stale checkout and failed localStorage writes leave cart, pantry and history intact', () => {
  const current = setup();
  const storage = {getItem:()=>JSON.stringify(current),setItem(){throw new Error('quota');}};
  store.load(storage);
  const previous = structuredClone(store.get());
  for (const invalid of [row('鸡蛋','个',-4),row('鸡蛋','个',1.5),null]) {
    assert.equal(intake.confirmDishes(store.get(),{fromCart:true,dishes:[{recipeId:'d1',ingredients:[invalid]}]}).ok,false);
  }
  const copy = structuredClone(store.get());
  assert.ok(intake.confirmDishes(copy,request).ok);
  assert.equal(copy.pantry[0].amount,2500);
  assert.equal(store.commitMeal(copy,storage),false);
  assert.deepEqual(store.get(),previous);
  copy.prefs.cart = {d1:1,d2:1};
  assert.equal(intake.confirmDishes(copy,request).ok,false);
  assert.equal(copy.pantry[0].amount,2500);
});

test('name-only shopping list and quantity drafts respect available stock', () => {
  const m = setup();
  assert.deepEqual(shopping.generate(m,['d1']).generated.map(i=>[i.name,i.amount]),[['番茄',0]]);
  assert.equal(pantry.validateInput(m,{name:'番茄',amountText:'1',unit:'个'}).ok,true);
  m.prefs.cookDraft.d1 = {customRows:true,ingredients:[tomato,egg]};
  assert.deepEqual(shopping.generate(m,['d1']).generated.map(i=>[i.name,i.amount]),[['番茄',200000]]);
});

test('ZIP and reload preserve missing totals, partial drafts, custom grams, categories and servings', () => {
  const m = setup();
  assert.ok(intake.confirmDishes(m,{fromCart:true,dishes:[{recipeId:'d1',ingredients:[row('鸡蛋','个',null)]}]}).ok);
  m.prefs.unitWeights['["鸡蛋","个"]'] = 54;
  m.prefs.cart.d1 = 1;
  m.prefs.cookDraft.d1 = {checked:true,customRows:true,ingredients:[egg,row('番茄','克',null)]};
  m.recipes[0].category = 'canteen';
  const packed = backup.buildBackup(m,[]);
  assert.ok(packed.ok,packed.error);
  const parsed = backup.parseBackup(packed.bytes);
  assert.ok(parsed.ok,parsed.error);
  const restored = store.normalize(parsed.model);
  assert.equal(restored.meals[0].kcal,null);
  assert.equal(restored.prefs.cookDraft.d1.ingredients[1].amount,null);
  assert.equal(restored.prefs.cookDraft.d1.customRows,true);
  assert.equal(intake.gramsPerUnit(restored,'鸡蛋','个'),54);
  assert.equal(restored.recipes[0].category,'canteen');
  assert.equal(restored.recipes[0].portion,250000);
  delete restored.recipes[0].category;
  assert.equal(store.normalize(restored).recipes[0].category,'hot');
});

test('unconvertible units do not deduct unrelated stock or add invented calories', () => {
  const m = setup();
  const result = intake.confirmDishes(m,{fromCart:true,dishes:[{recipeId:'d1',ingredients:[row('鸡蛋','盒',1000)]}]});
  assert.ok(result.ok);
  assert.match(result.warnings.join(''),/单位无法换算/);
  assert.equal(m.pantry[0].amount,4500);
  assert.equal(m.meals[0].kcal,null);
  assert.equal(intake.averageForRecipe(m,'d1'),null);
});


test('staples are exempt even if the owner entered a stock quantity', () => {
  const m = setup();
  m.pantry[0].staple = true;
  const result = intake.confirmDishes(m,request);
  assert.ok(result.ok);
  assert.equal(m.pantry[0].amount,4500);
  assert.equal(m.meals[0].kcal,360000);
});
