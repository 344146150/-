(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.batches', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { batches: api });
  if (typeof document !== 'undefined' && document.readyState === 'loading') {
    document.write('<script src="js/views/cook.js"><\/script>');
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  const IMMUTABLE_FIELDS = ['id', 'recipeId', 'recipeName', 'cookedAt', 'requirements', 'deductions', 'kcalPer100g'];

  function trim(value) {
    return String(value == null ? '' : value).trim();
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

  function newId(prefix) {
    return (prefix || 'b') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  function deductionKey(name, unit) {
    return trim(name) + '\u0000' + trim(unit);
  }

  function pantryList(model) {
    return model && Array.isArray(model.pantry) ? model.pantry : [];
  }

  function findRecipe(model, recipeId) {
    if (!model || !Array.isArray(model.recipes)) return null;
    return model.recipes.find(function (recipe) { return recipe.id === recipeId; }) || null;
  }

  function findBatch(model, batchId) {
    if (!model || !Array.isArray(model.batches)) return null;
    return model.batches.find(function (batch) { return batch.id === batchId; }) || null;
  }

  function findPantryExact(model, name, unit) {
    const targetName = trim(name);
    const targetUnit = trim(unit);
    return pantryList(model).find(function (item) {
      return trim(item.name) === targetName && trim(item.unit) === targetUnit;
    }) || null;
  }

  function findPantrySameName(model, name) {
    const targetName = trim(name);
    return pantryList(model).find(function (item) { return trim(item.name) === targetName; }) || null;
  }

  function aggregateRequirements(recipe) {
    const rows = [];
    const index = new Map();
    const ingredients = Array.isArray(recipe && recipe.ingredients) ? recipe.ingredients : [];
    for (const raw of ingredients) {
      const name = trim(raw && raw.name);
      const unit = trim(raw && raw.unit);
      if (!name || !unit || !Number.isSafeInteger(raw.amount) || raw.amount <= 0) {
        return { ok: false, code: 'INVALID_RECIPE', error: '菜谱原料不完整，无法开始做菜' };
      }
      const key = deductionKey(name, unit);
      if (index.has(key)) {
        const existing = rows[index.get(key)];
        existing.amount = decimal.add(existing.amount, raw.amount);
      } else {
        index.set(key, rows.length);
        rows.push({ name: name, unit: unit, amount: raw.amount });
      }
    }
    if (!rows.length) return { ok: false, code: 'INVALID_RECIPE', error: '菜谱至少需要一行原料' };
    return { ok: true, rows: rows };
  }

  function planRequirement(model, requirement) {
    const name = trim(requirement.name);
    const unit = trim(requirement.unit);
    const demand = requirement.amount;
    const base = { name: name, unit: unit, demand: demand, actual: 0, shortage: demand, status: 'missing', pantryId: null, message: '' };
    const exact = findPantryExact(model, name, unit);
    if (exact && exact.staple) {
      return Object.assign(base, {
        pantryId: exact.id,
        status: 'exempt',
        shortage: 0,
        stockBefore: Number.isSafeInteger(exact.amount) ? exact.amount : undefined,
        stockAfter: Number.isSafeInteger(exact.amount) ? exact.amount : undefined,
        message: '常备，不扣减'
      });
    }
    if (exact) {
      const available = Number.isSafeInteger(exact.amount) && exact.amount > 0 ? exact.amount : 0;
      const actual = decimal.compare(available, demand) >= 0 ? demand : available;
      const shortage = decimal.sub(demand, actual);
      return Object.assign(base, {
        pantryId: exact.id,
        actual: actual,
        shortage: shortage,
        stockBefore: available,
        stockAfter: decimal.sub(available, actual),
        status: shortage === 0 ? 'enough' : (actual > 0 ? 'shortage' : 'empty'),
        message: shortage === 0 ? '足够' : '缺 ' + decimal.format(shortage) + ' ' + unit
      });
    }
    const sameName = findPantrySameName(model, name);
    if (sameName) {
      return Object.assign(base, {
        status: 'unit_mismatch',
        pantryUnit: trim(sameName.unit),
        message: '单位不一致（需要 ' + decimal.format(demand) + ' ' + unit + '，库存为 ' + trim(sameName.unit) + '）'
      });
    }
    return Object.assign(base, { message: '缺 ' + decimal.format(demand) + ' ' + unit });
  }

  function previewBatch(model, recipeOrId, options) {
    const opts = options || {};
    const recipe = typeof recipeOrId === 'string' ? findRecipe(model, recipeOrId) : recipeOrId;
    if (!recipe) return { ok: false, code: 'RECIPE_NOT_FOUND', error: '菜谱不存在' };
    const recipeName = trim(recipe.name);
    if (!recipeName) return { ok: false, code: 'INVALID_RECIPE', error: '菜谱缺少菜名' };
    const aggregated = aggregateRequirements(recipe);
    if (!aggregated.ok) return aggregated;
    const rows = aggregated.rows.map(function (requirement) { return planRequirement(model, requirement); });
    const shortages = rows.filter(function (row) {
      return row.status !== 'exempt' && row.status !== 'enough' && row.shortage > 0;
    }).map(function (row) {
      return {
        name: row.name,
        unit: row.unit,
        demand: row.demand,
        actual: row.actual,
        shortage: row.shortage,
        reason: row.status,
        pantryUnit: row.pantryUnit || null,
        message: row.message
      };
    });
    const now = opts.now instanceof Date ? opts.now : (opts.now ? new Date(opts.now) : new Date());
    const date = /^\d{4}-\d{2}-\d{2}$/.test(trim(opts.date)) ? trim(opts.date) : localDate(now);
    return {
      ok: true,
      recipe: recipe,
      recipeId: recipe.id || null,
      recipeName: recipeName,
      date: date,
      rows: rows,
      shortages: shortages,
      shortageMessage: shortageMessage(shortages)
    };
  }

  function shortageMessage(shortages) {
    return (shortages || []).map(function (item) {
      if (item.reason === 'unit_mismatch') {
        return '单位不一致：' + item.name + '（需要 ' + decimal.format(item.demand) + ' ' + item.unit + '，库存为 ' + item.pantryUnit + '）';
      }
      return '缺 ' + decimal.format(item.shortage) + ' ' + item.unit + item.name;
    }).join('；');
  }

  function createBatch(model, recipeOrId, options) {
    const opts = options || {};
    const now = opts.now instanceof Date ? opts.now : (opts.now ? new Date(opts.now) : new Date());
    const preview = previewBatch(model, recipeOrId, { date: opts.date, now: now });
    if (!preview.ok) return preview;
    if (!Array.isArray(model.batches)) model.batches = [];

    preview.rows.forEach(function (row) {
      if (row.status === 'exempt' || row.status === 'missing' || row.status === 'unit_mismatch') return;
      const pantryItem = pantryList(model).find(function (item) { return item.id === row.pantryId; });
      if (!pantryItem) return;
      const nextAmount = row.stockAfter;
      if (!Number.isSafeInteger(nextAmount) || nextAmount < 0) return;
      pantryItem.amount = nextAmount;
    });

    const requirements = preview.rows.map(function (row) {
      return { name: row.name, unit: row.unit, amount: row.demand };
    });
    const deductions = preview.rows.map(function (row) {
      const entry = { name: row.name, unit: row.unit, demand: row.demand, actual: row.actual };
      if (Number.isSafeInteger(row.stockBefore)) entry.stockBefore = row.stockBefore;
      if (Number.isSafeInteger(row.stockAfter)) entry.stockAfter = row.stockAfter;
      return entry;
    });
    const recipe = preview.recipe;
    const batch = {
      id: newId('b'),
      recipeId: recipe.id || null,
      recipeName: preview.recipeName,
      date: preview.date,
      cookedAt: localDateTime(now),
      requirements: requirements,
      deductions: deductions,
      kcalPer100g: Number.isSafeInteger(recipe.kcalPer100g) && recipe.kcalPer100g >= 0 ? recipe.kcalPer100g : null,
      coverPhotoId: trim(opts.coverPhotoId) || null
    };
    model.batches.push(batch);
    return {
      ok: true,
      batch: batch,
      rows: preview.rows,
      shortages: preview.shortages,
      shortageMessage: preview.shortageMessage
    };
  }

  function validDate(value) {
    const text = trim(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const parts = text.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2];
  }

  function updateBatch(model, batchId, patch) {
    const batch = findBatch(model, batchId);
    if (!batch) return { ok: false, code: 'NOT_FOUND', error: '批次不存在' };
    const source = patch || {};
    for (const field of IMMUTABLE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(source, field)) {
        const current = batch[field];
        const next = source[field];
        if (JSON.stringify(current) !== JSON.stringify(next)) {
          return { ok: false, code: 'IMMUTABLE_FIELD', error: '批次原料、扣减和热量快照不可修改' };
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(source, 'date')) {
      if (!validDate(source.date)) return { ok: false, code: 'INVALID_DATE', error: '请选择有效日期' };
      batch.date = trim(source.date);
    }
    if (Object.prototype.hasOwnProperty.call(source, 'coverPhotoId')) {
      const photoId = trim(source.coverPhotoId);
      batch.coverPhotoId = photoId || null;
    }
    return { ok: true, batch: batch };
  }

  function updateBatchDate(model, batchId, date) {
    return updateBatch(model, batchId, { date: date });
  }

  function setCover(model, batchId, photoId) {
    const batch = findBatch(model, batchId);
    if (!batch) return { ok: false, code: 'NOT_FOUND', error: '批次不存在' };
    const previousPhotoId = batch.coverPhotoId || null;
    const nextPhotoId = trim(photoId) || null;
    batch.coverPhotoId = nextPhotoId;
    return {
      ok: true,
      batch: batch,
      previousPhotoId: previousPhotoId,
      changed: previousPhotoId !== nextPhotoId
    };
  }

  async function replaceCover(model, batchId, photoId, files) {
    const result = setCover(model, batchId, photoId);
    if (!result.ok) return result;
    if (result.previousPhotoId && result.previousPhotoId !== result.batch.coverPhotoId && files && typeof files.removePhoto === 'function') {
      try {
        await files.removePhoto(result.previousPhotoId);
        result.cleaned = true;
      } catch (error) {
        result.cleaned = false;
        result.cleanupError = error;
      }
    }
    return result;
  }

  function buildDeletePlan(model, batchId) {
    const batch = findBatch(model, batchId);
    if (!batch) return { ok: false, code: 'NOT_FOUND', error: '批次不存在' };
    const items = [];
    (batch.deductions || []).forEach(function (deduction) {
      const actual = Number.isSafeInteger(deduction.actual) && deduction.actual > 0 ? deduction.actual : 0;
      if (actual <= 0) return;
      const name = trim(deduction.name);
      const unit = trim(deduction.unit);
      const exact = findPantryExact(model, name, unit);
      if (exact) {
        items.push({
          key: deductionKey(name, unit),
          name: name,
          unit: unit,
          actual: actual,
          targetId: exact.id,
          targetName: exact.name,
          needsTarget: false,
          candidates: []
        });
        return;
      }
      const candidates = pantryList(model).filter(function (item) {
        return trim(item.unit) === unit;
      }).map(function (item) {
        return { id: item.id, name: item.name, unit: item.unit, amount: item.amount, staple: Boolean(item.staple) };
      });
      items.push({
        key: deductionKey(name, unit),
        name: name,
        unit: unit,
        actual: actual,
        targetId: null,
        targetName: null,
        needsTarget: true,
        candidates: candidates
      });
    });
    const servingsCount = (model && Array.isArray(model.servings) ? model.servings : []).filter(function (serving) {
      return serving.batchId === batchId;
    }).length;
    return {
      ok: true,
      batchId: batchId,
      recipeName: batch.recipeName,
      coverPhotoId: batch.coverPhotoId || null,
      items: items,
      needsTargets: items.filter(function (item) { return item.needsTarget; }),
      servingsCount: servingsCount
    };
  }

  function deleteBatch(model, batchId, options) {
    const opts = options || {};
    const targets = opts.targets || {};
    const plan = buildDeletePlan(model, batchId);
    if (!plan.ok) return plan;
    const missingTargets = [];
    const resolvedTargets = [];
    plan.items.forEach(function (item) {
      let target = null;
      if (!item.needsTarget) {
        target = pantryList(model).find(function (entry) { return entry.id === item.targetId; }) || null;
      } else {
        const targetId = targets[item.key] || targets[item.name + '|' + item.unit] || null;
        target = pantryList(model).find(function (entry) { return entry.id === targetId; }) || null;
        if (!target || trim(target.unit) !== item.unit) {
          missingTargets.push(item);
          return;
        }
      }
      if (!target) {
        missingTargets.push(item);
        return;
      }
      resolvedTargets.push({ item: item, target: target });
    });
    if (missingTargets.length) {
      return {
        ok: false,
        code: 'TARGET_REQUIRED',
        error: '请为已改名或删除的食材选择同单位库存目标',
        missingTargets: missingTargets
      };
    }
    const restored = [];
    resolvedTargets.forEach(function (entry) {
      const target = entry.target;
      const base = Number.isSafeInteger(target.amount) && target.amount >= 0 ? target.amount : 0;
      target.amount = decimal.add(base, entry.item.actual);
      restored.push({
        key: entry.item.key,
        name: entry.item.name,
        unit: entry.item.unit,
        actual: entry.item.actual,
        targetId: target.id,
        targetName: target.name
      });
    });
    const index = model.batches.findIndex(function (batch) { return batch.id === batchId; });
    const removed = model.batches.splice(index, 1)[0];
    let retainedServings = 0;
    if (Array.isArray(model.servings)) {
      model.servings.forEach(function (serving) {
        if (serving.batchId === batchId) {
          if (!trim(serving.recipeName)) serving.recipeName = removed.recipeName;
          serving.batchId = null;
          retainedServings += 1;
        }
      });
    }
    return {
      ok: true,
      batch: removed,
      restored: restored,
      retainedServings: retainedServings,
      coverPhotoId: removed.coverPhotoId || null,
      deletedCount: 1
    };
  }

  async function deleteBatchWithCover(model, batchId, options, files) {
    const result = deleteBatch(model, batchId, options);
    if (!result.ok) return result;
    if (result.coverPhotoId && files && typeof files.removePhoto === 'function') {
      try {
        await files.removePhoto(result.coverPhotoId);
        result.coverRemoved = true;
      } catch (error) {
        result.coverRemoved = false;
        result.coverError = error;
      }
    }
    return result;
  }

  return Object.freeze({
    owner: 'W2',
    ready: true,
    aggregateRequirements: aggregateRequirements,
    previewBatch: previewBatch,
    createBatch: createBatch,
    findBatch: findBatch,
    updateBatch: updateBatch,
    updateBatchDate: updateBatchDate,
    setCover: setCover,
    replaceCover: replaceCover,
    buildDeletePlan: buildDeletePlan,
    deleteBatch: deleteBatch,
    deleteBatchWithCover: deleteBatchWithCover,
    shortageMessage: shortageMessage,
    localDate: localDate,
    localDateTime: localDateTime
  });
});
