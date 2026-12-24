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
const servings = require('../js/domain/servings.js');
const goal = require('../js/domain/goal.js');

function emptyModel(overrides = {}) {
  return {
    version: 2,
    recipes: [],
    pantry: [
      { id: 'p_tomato', name: '番茄', unit: '克', amount: 300000, staple: false },
      { id: 'p_egg', name: '鸡蛋', unit: '个', amount: 6000, staple: false },
      { id: 'p_scallion', name: '葱', unit: '根', amount: null, staple: true }
    ],
    batches: [
      {
        id: 'b_dense',
        recipeId: 'r_1',
        recipeName: '番茄炒蛋',
        date: '2026-12-22',
        cookedAt: '2026-12-22T18:00:00+08:00',
        requirements: [],
        deductions: [],
        kcalPer100g: 150000,
        coverPhotoId: null
      },
      {
        id: 'b_nodense',
        recipeId: 'r_2',
        recipeName: '葱油拌面',
        date: '2026-12-22',
        cookedAt: '2026-12-22T19:00:00+08:00',
        requirements: [],
        deductions: [],
        kcalPer100g: null,
        coverPhotoId: null
      }
    ],
    servings: [],
    goal: { enabled: false, kcal: null },
    shopping: [],
    prefs: { favorites: [], recipeOrder: [], cart: {}, checks: { favorites: [], cartPrepared: [], me: [] }, ui: { defaultUnit: '克' } },
    ...overrides
  };
}

test('R6 weight conversion: 200g at 150 kcal/100g = 300 kcal, manual 400 kcal, total 700 kcal', () => {
  const model = emptyModel();
  assert.equal(servings.kcalFromWeight(decimal.parse('200'), decimal.parse('150')), decimal.parse('300'));

  const weighted = servings.add(model, { batchId: 'b_dense', date: '2026-12-22', weightText: '200' });
  assert.equal(weighted.ok, true);
  assert.equal(weighted.serving.batchId, 'b_dense');
  assert.equal(weighted.serving.recipeName, '番茄炒蛋');
  assert.equal(weighted.serving.weight, 200000);
  assert.equal(weighted.serving.kcal, 300000);
  assert.equal(weighted.serving.source, 'weight');

  const manual = servings.add(model, { batchId: 'b_dense', date: '2026-12-22', kcalText: '400' });
  assert.equal(manual.ok, true);
  assert.equal(manual.serving.weight, null);
  assert.equal(manual.serving.kcal, 400000);
  assert.equal(manual.serving.source, 'manual');

  assert.equal(servings.servingsOn(model, '2026-12-22').length, 2);
  assert.equal(servings.knownKcal(model, '2026-12-22'), 700000);
  assert.equal(servings.unfilledCount(model, '2026-12-22'), 0);
  assert.equal(servings.sourceLabel(weighted.serving), '重量换算');
  assert.equal(servings.sourceLabel(manual.serving), '手动总热量');
  assert.equal(servings.formatKcal(700000), '700');
});

test('R6 unfilled count, zero is legal, invalid inputs are rejected', () => {
  const model = emptyModel();
  const unfilled = servings.add(model, { batchId: 'b_dense', date: '2026-12-22' });
  assert.equal(unfilled.ok, true);
  assert.equal(unfilled.serving.source, 'unfilled');
  assert.equal(unfilled.serving.weight, null);
  assert.equal(unfilled.serving.kcal, null);
  assert.equal(servings.knownKcal(model, '2026-12-22'), 0);
  assert.equal(servings.unfilledCount(model, '2026-12-22'), 1);

  const zeroWeight = servings.add(model, { batchId: 'b_dense', date: '2026-12-22', weightText: '0' });
  assert.equal(zeroWeight.ok, true);
  assert.equal(zeroWeight.serving.weight, 0);
  assert.equal(zeroWeight.serving.kcal, 0);
  assert.equal(zeroWeight.serving.source, 'weight');

  const zeroKcal = servings.add(model, { date: '2026-12-22', recipeName: '白水', kcalText: '0' });
  assert.equal(zeroKcal.ok, true);
  assert.equal(zeroKcal.serving.kcal, 0);
  assert.equal(zeroKcal.serving.source, 'manual');
  assert.equal(servings.knownKcal(model, '2026-12-22'), 0);
  assert.equal(servings.unfilledCount(model, '2026-12-22'), 1);

  for (const text of ['-1', '-0.001', 'abc', '1.2345', '1e3', 'NaN']) {
    assert.equal(servings.validateInput(model, { batchId: 'b_dense', date: '2026-12-22', weightText: text }).ok, false, text);
    assert.equal(servings.validateInput(model, { batchId: 'b_dense', date: '2026-12-22', kcalText: text }).ok, false, text);
  }
  assert.equal(servings.validateInput(model, { batchId: 'b_dense', date: '2026-12-22', weightText: '100', kcalText: '200' }).code, 'BOTH_PROVIDED');
  assert.equal(servings.validateInput(model, { batchId: 'b_dense', date: '2026-02-30', weightText: '100' }).code, 'INVALID_DATE');
  assert.equal(servings.validateInput(model, { batchId: 'b_missing', date: '2026-12-22' }).code, 'BATCH_NOT_FOUND');
});

test('R6 weight without density prompts for manual kcal or unfilled and never fabricates kcal', () => {
  const model = emptyModel();
  const result = servings.add(model, { batchId: 'b_nodense', date: '2026-12-22', weightText: '100' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NO_DENSITY');
  assert.match(result.error, /未填热量密度/);
  assert.match(result.error, /改填总热量/);
  assert.match(result.error, /保存为未填/);
  assert.equal(model.servings.length, 0);

  const unfilled = servings.add(model, { batchId: 'b_nodense', date: '2026-12-22', weightText: '100', saveAsUnfilled: true });
  assert.equal(unfilled.ok, true);
  assert.equal(unfilled.serving.source, 'unfilled');
  assert.equal(unfilled.serving.kcal, null);
  assert.equal(unfilled.serving.weight, 100000);
  assert.equal(servings.unfilledCount(model, '2026-12-22'), 1);

  const manual = servings.add(model, { batchId: 'b_nodense', date: '2026-12-22', kcalText: '250' });
  assert.equal(manual.ok, true);
  assert.equal(manual.serving.kcal, 250000);
  assert.equal(manual.serving.source, 'manual');
  assert.equal(servings.knownKcal(model, '2026-12-22'), 250000);
});

test('R10 goal: default off, 1800 -> remaining 1100, change to 1500 -> remaining 800', () => {
  const model = emptyModel();
  assert.deepEqual(goal.getGoal(model), { enabled: false, kcal: null });

  assert.equal(goal.parseIntegerKcal('0').ok, true);
  assert.equal(goal.parseIntegerKcal('1800').value, 1800000);
  assert.equal(goal.parseIntegerKcal(' 1500 ').value, 1500000);
  for (const bad of ['', '-1', '1.5', '12.5', 'abc', '1e3', 'NaN']) {
    assert.equal(goal.parseIntegerKcal(bad).ok, false, bad);
  }

  let result = goal.setGoal(model, { enabled: true, kcalText: '1800' });
  assert.equal(result.ok, true);
  assert.deepEqual(model.goal, { enabled: true, kcal: 1800000 });
  let state = goal.evaluate(model, '2026-12-22', decimal.parse('700'), '2026-12-22');
  assert.equal(state.applies, true);
  assert.equal(state.target, 1800000);
  assert.equal(state.remaining, 1100000);
  assert.equal(state.excess, null);

  result = goal.setGoal(model, { enabled: true, kcalText: '1500' });
  assert.equal(result.ok, true);
  state = goal.evaluate(model, '2026-12-22', decimal.parse('700'), '2026-12-22');
  assert.equal(state.remaining, 800000);
  assert.equal(state.excess, null);

  state = goal.evaluate(model, '2026-12-22', decimal.parse('1700'), '2026-12-22');
  assert.equal(state.remaining, null);
  assert.equal(state.excess, 200000);

  const before = JSON.stringify(model.goal);
  result = goal.setGoal(model, { enabled: true, kcalText: '12.5' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'GOAL_INVALID');
  assert.equal(JSON.stringify(model.goal), before);
  assert.equal(goal.setGoal(model, { enabled: true, kcalText: '' }).code, 'GOAL_REQUIRED');
  assert.equal(goal.setGoal(model, { enabled: true, kcalText: '0' }).ok, true);
  assert.deepEqual(model.goal, { enabled: true, kcal: 0 });
});

test('R10 goal disabled shows no remaining/excess; only applies to today, not yesterday', () => {
  const model = emptyModel();
  let state = goal.evaluate(model, '2026-12-22', decimal.parse('700'), '2026-12-22');
  assert.equal(state.applies, false);
  assert.equal(state.remaining, null);
  assert.equal(state.excess, null);

  goal.setGoal(model, { enabled: true, kcalText: '1500' });
  state = goal.evaluate(model, '2026-12-21', decimal.parse('700'), '2026-12-22');
  assert.equal(state.applies, false);
  assert.equal(state.remaining, null);
  assert.equal(state.excess, null);

  goal.setGoal(model, { enabled: true, kcalText: '1000' });
  state = goal.evaluate(model, '2026-12-21', decimal.parse('700'), '2026-12-22');
  assert.equal(state.applies, false);
  assert.equal(state.remaining, null);
  assert.equal(state.excess, null);
  state = goal.evaluate(model, '2026-12-22', decimal.parse('700'), '2026-12-22');
  assert.equal(state.remaining, 300000);

  goal.setGoal(model, { enabled: false, kcalText: '1500' });
  assert.equal(model.goal.enabled, false);
  state = goal.evaluate(model, '2026-12-22', decimal.parse('700'), '2026-12-22');
  assert.equal(state.applies, false);
  assert.equal(state.remaining, null);
  assert.equal(state.excess, null);
});

test('R1 cross-day resets today to zero while history stays intact; yesterday is not recomputed', () => {
  const model = emptyModel();
  servings.add(model, { batchId: 'b_dense', date: '2026-12-21', weightText: '200' });
  servings.add(model, { batchId: 'b_dense', date: '2026-12-21', kcalText: '400' });
  goal.setGoal(model, { enabled: true, kcalText: '1500' });

  const before = servings.history(model);
  assert.equal(before.length, 1);
  assert.equal(before[0].date, '2026-12-21');
  assert.equal(before[0].knownKcal, 700000);

  // Next day: today has no servings, so known is zero and the goal resets.
  assert.equal(servings.knownKcal(model, '2026-12-22'), 0);
  const nextDayGoal = goal.evaluate(model, '2026-12-22', servings.knownKcal(model, '2026-12-22'), '2026-12-22');
  assert.equal(nextDayGoal.remaining, 1500000);
  const yesterdayGoal = goal.evaluate(model, '2026-12-21', servings.knownKcal(model, '2026-12-21'), '2026-12-22');
  assert.equal(yesterdayGoal.applies, false);

  goal.setGoal(model, { enabled: true, kcalText: '1000' });
  const after = servings.history(model);
  assert.deepEqual(after, before);
  assert.equal(goal.evaluate(model, '2026-12-21', decimal.parse('700'), '2026-12-22').applies, false);
});

test('R6 delete serving only reduces kcal and leaves pantry; batch-deleted record keeps name snapshot', () => {
  const model = emptyModel();
  const pantryBefore = JSON.stringify(model.pantry);
  const first = servings.add(model, { batchId: 'b_dense', date: '2026-12-22', weightText: '200' });
  assert.equal(first.ok, true);
  assert.equal(servings.knownKcal(model, '2026-12-22'), 300000);

  const removed = servings.remove(model, first.serving.id);
  assert.equal(removed.ok, true);
  assert.equal(servings.knownKcal(model, '2026-12-22'), 0);
  assert.equal(JSON.stringify(model.pantry), pantryBefore);
  assert.equal(servings.remove(model, first.serving.id).code, 'NOT_FOUND');

  const linked = servings.add(model, { batchId: 'b_dense', date: '2026-12-22', kcalText: '400' });
  assert.equal(linked.ok, true);
  // Simulate the R7 batch-deletion outcome: batch is gone, serving becomes independent.
  model.batches = model.batches.filter((batch) => batch.id !== 'b_dense');
  model.servings.forEach((item) => { if (item.batchId === 'b_dense') item.batchId = null; });
  assert.equal(model.servings[0].batchId, null);
  assert.equal(model.servings[0].recipeName, '番茄炒蛋');
  assert.equal(model.servings[0].kcal, 400000);
  assert.equal(servings.knownKcal(model, '2026-12-22'), 400000);
  assert.equal(servings.validateInput(model, { batchId: 'b_dense', date: '2026-12-22', kcalText: '100' }).code, 'BATCH_NOT_FOUND');
});

test('persistence keeps goal and servings across store reload', () => {
  const model = emptyModel();
  servings.add(model, { batchId: 'b_dense', date: '2026-12-22', weightText: '200' });
  servings.add(model, { batchId: 'b_dense', date: '2026-12-22', kcalText: '400' });
  goal.setGoal(model, { enabled: true, kcalText: '1500' });

  const memory = new Map();
  const storage = {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, value); }
  };
  store.replace(model, storage);
  const reloaded = store.load(storage);
  assert.deepEqual(reloaded.goal, { enabled: true, kcal: 1500000 });
  assert.equal(reloaded.servings.length, 2);
  assert.equal(servings.knownKcal(reloaded, '2026-12-22'), 700000);
  assert.equal(goal.evaluate(reloaded, '2026-12-22', servings.knownKcal(reloaded, '2026-12-22'), '2026-12-22').remaining, 800000);
});

test('16 PNG assets remain byte-identical to source-review baseline', () => {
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
