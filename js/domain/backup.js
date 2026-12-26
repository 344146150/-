(function (root, factory) {
  'use strict';
  const zipModule = (root.HCF && root.HCF.zip) || (typeof require === 'function' ? require('../core/zip.js') : null);
  const scriptUrl = typeof document !== 'undefined' && document.currentScript && document.currentScript.src ? document.currentScript.src : '';
  const api = factory(root, zipModule, scriptUrl);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.backup', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { backup: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, initialZip, scriptUrl) {
  'use strict';

  const BACKUP_VERSION = 2;
  const SUPPORTED_VERSIONS = Object.freeze([1, 2]);
  const BACKUP_FORMAT = 'hunaochufang-backup';
  const PRIVACY_NOTICE = '备份含热量记录与照片，请勿公开分享';
  const MANIFEST_FILE = 'manifest.json';
  const DATA_FILE = 'data.json';
  const PHOTO_PREFIX = 'photos/';
  const COUNT_KEYS = ['recipes', 'pantry', 'batches', 'servings', 'meals', 'shopping', 'photos'];
  let zip = initialZip || null;
  let zipPromise = null;

  function fail(code, error) {
    return { ok: false, code: code, error: error };
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (typeof ArrayBuffer !== 'undefined' && (ArrayBuffer.isView(value) || value instanceof ArrayBuffer)) return false;
    return true;
  }

  function isNonNegativeInt(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function pad4(value) {
    return String(value).padStart(4, '0');
  }

  function validDateText(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parts = value.split('-').map(Number);
    const check = new Date(parts[0], parts[1] - 1, parts[2]);
    return check.getFullYear() === parts[0] && check.getMonth() === parts[1] - 1 && check.getDate() === parts[2];
  }

  function filenameFor(date) {
    const value = date instanceof Date ? date : new Date();
    return 'hunaochufang-backup-' + pad4(value.getFullYear()) + pad2(value.getMonth() + 1) + pad2(value.getDate()) +
      '-' + pad2(value.getHours()) + pad2(value.getMinutes()) + pad2(value.getSeconds()) + '.zip';
  }

  function ensureZip() {
    if (zip) return Promise.resolve(zip);
    if (root.HCF && root.HCF.zip) {
      zip = root.HCF.zip;
      return Promise.resolve(zip);
    }
    if (typeof document === 'undefined') return Promise.reject(new Error('ZIP 模块不可用'));
    if (!zipPromise) {
      zipPromise = new Promise(function (resolve, reject) {
        const script = document.createElement('script');
        if (scriptUrl) {
          try {
            script.src = new URL('../core/zip.js', scriptUrl).href;
          } catch (_) {
            script.src = 'js/core/zip.js';
          }
        } else {
          script.src = 'js/core/zip.js';
        }
        script.onload = function () {
          zip = root.HCF && root.HCF.zip;
          if (zip) resolve(zip);
          else reject(new Error('ZIP 模块加载失败'));
        };
        script.onerror = function () { reject(new Error('ZIP 模块加载失败')); };
        document.head.appendChild(script);
      });
    }
    return zipPromise;
  }

  function activeZip() {
    return zip || (root.HCF && root.HCF.zip) || null;
  }

  function referencedPhotoIds(model) {
    const ids = [];
    const seen = new Set();
    const batches = model && Array.isArray(model.batches) ? model.batches : [];
    batches.concat(model.recipes || []).forEach(function (batch) {
      const id = batch && typeof batch.coverPhotoId === 'string' ? batch.coverPhotoId.trim() : '';
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    });
    return ids;
  }

  function countModel(model, photoCount) {
    const source = model || {};
    return {
      recipes: Array.isArray(source.recipes) ? source.recipes.length : 0,
      pantry: Array.isArray(source.pantry) ? source.pantry.length : 0,
      batches: Array.isArray(source.batches) ? source.batches.length : 0,
      servings: Array.isArray(source.servings) ? source.servings.length : 0,
      meals: Array.isArray(source.meals) ? source.meals.length : 0,
      shopping: Array.isArray(source.shopping) ? source.shopping.length : 0,
      photos: isNonNegativeInt(photoCount) ? photoCount : 0
    };
  }

  function errorCode(message) {
    if (/同名食材/.test(message)) return 'DUPLICATE_PANTRY';
    if (/不存在|引用/.test(message)) return 'FOREIGN_KEY';
    if (/非负/.test(message)) return 'NEGATIVE_VALUE';
    return 'INVALID_DATA';
  }

  // All validation throws are caught by callers; nothing mutates before this function succeeds.
  function validateBackupModel(raw) {
    if (!isPlainObject(raw)) throw new Error('data.json 顶层必须是对象');
    if (SUPPORTED_VERSIONS.indexOf(raw.version) < 0) {
      const error = new Error('数据版本不受支持：' + String(raw.version) + '（当前支持版本 1 或 2）');
      error.code = 'UNSUPPORTED_VERSION';
      throw error;
    }
    if (!Array.isArray(raw.recipes)) throw new Error('data.json 缺少数组：recipes');
    if (!Array.isArray(raw.pantry)) throw new Error('data.json 缺少数组：pantry');
    if (!Array.isArray(raw.batches)) throw new Error('data.json 缺少数组：batches');
    if (!Array.isArray(raw.servings)) throw new Error('data.json 缺少数组：servings');
    if (!Array.isArray(raw.shopping)) throw new Error('data.json 缺少数组：shopping');
    if (!isPlainObject(raw.goal)) throw new Error('data.json 缺少 goal 对象');
    if (!isPlainObject(raw.prefs)) throw new Error('data.json 缺少 prefs 对象');

    const referencedPhotos = new Set();
    const recipeIds = new Set();
    raw.recipes.forEach(function (recipe, index) {
      const label = 'recipes[' + index + ']';
      if (!isPlainObject(recipe)) throw new Error(label + ' 必须是对象');
      const id = text(recipe.id);
      if (!id) throw new Error(label + ' 缺少菜谱 ID');
      if (recipeIds.has(id)) throw new Error('菜谱 ID 重复：' + id);
      recipeIds.add(id);
      if (recipe.coverPhotoId != null) {
        if (typeof recipe.coverPhotoId !== 'string' || !recipe.coverPhotoId.trim()) throw new Error('菜品缩略图 ID 无效');
        referencedPhotos.add(recipe.coverPhotoId);
      }
      const name = text(recipe.name);
      if (!name) throw new Error(label + ' 缺少菜名');
      if (!Array.isArray(recipe.ingredients)) throw new Error('菜谱“' + name + '”的原料必须是数组');
      recipe.ingredients.forEach(function (ingredient, ingredientIndex) {
        const ingredientLabel = '菜谱“' + name + '”原料[' + ingredientIndex + ']';
        if (!isPlainObject(ingredient)) throw new Error(ingredientLabel + ' 必须是对象');
        if (!text(ingredient.name)) throw new Error(ingredientLabel + ' 缺少名称');
        if (!text(ingredient.unit)) throw new Error(ingredientLabel + ' 缺少单位');
        if (!isNonNegativeInt(ingredient.amount)) throw new Error(ingredientLabel + ' 用量必须是非负千分位整数');
      });
      if (recipe.kcalPer100g !== undefined && recipe.kcalPer100g !== null && !isNonNegativeInt(recipe.kcalPer100g)) {
        throw new Error('菜谱“' + name + '”热量密度必须是非负千分位整数或 null');
      }
      if (recipe.price !== undefined && !(typeof recipe.price === 'number' && Number.isFinite(recipe.price) && recipe.price >= 0)) {
        throw new Error('菜谱“' + name + '”价格必须是非负数字');
      }
      if (recipe.rating !== undefined && recipe.rating !== null &&
          !(typeof recipe.rating === 'number' && Number.isFinite(recipe.rating) && recipe.rating >= 0 && recipe.rating <= 5)) {
        throw new Error('菜谱“' + name + '”评分必须是 0 到 5 的数字或 null');
      }
      if (recipe.steps !== undefined) {
        if (!Array.isArray(recipe.steps) || recipe.steps.some(function (step) { return typeof step !== 'string'; })) {
          throw new Error('菜谱“' + name + '”做菜步骤必须是文本数组');
        }
      }
      if (recipe.summary !== undefined && typeof recipe.summary !== 'string') throw new Error('菜谱“' + name + '”摘要必须是文本');
      if (recipe.portion != null && (!Number.isSafeInteger(recipe.portion) || recipe.portion <= 0 || recipe.portion > 999999000)) {
        throw new Error('默认份量无效');
      }
      if (recipe.category !== undefined && typeof recipe.category !== 'string') throw new Error('菜谱“' + name + '”分类必须是文本');
      if (recipe.art !== undefined && typeof recipe.art !== 'string') throw new Error('菜谱“' + name + '”食物图标识必须是文本');
    });

    const pantryIds = new Set();
    const pantryNames = new Set();
    raw.pantry.forEach(function (item, index) {
      const label = 'pantry[' + index + ']';
      if (!isPlainObject(item)) throw new Error(label + ' 必须是对象');
      const id = text(item.id);
      if (!id) throw new Error(label + ' 缺少食材 ID');
      if (pantryIds.has(id)) throw new Error('食材 ID 重复：' + id);
      pantryIds.add(id);
      const name = text(item.name);
      const unit = text(item.unit);
      if (!name) throw new Error(label + ' 缺少食材名称');
      if (!unit) throw new Error('食材“' + name + '”缺少单位');
      if (item.staple !== undefined && typeof item.staple !== 'boolean') throw new Error('食材“' + name + '”常备标记必须是布尔值');
      const staple = item.staple === true;
      if (item.amount === null) {
        if (!staple) throw new Error('非常备食材数量不能为空：' + name);
      } else if (!isNonNegativeInt(item.amount)) {
        throw new Error('食材“' + name + '”数量必须是非负千分位整数或常备空值');
      }
      if (pantryNames.has(name)) throw new Error('小菜园存在同名食材：' + name + '（同名只允许一条）');
      pantryNames.add(name);
    });

    const batchIds = new Set();
    raw.batches.forEach(function (batch, index) {
      const label = 'batches[' + index + ']';
      if (!isPlainObject(batch)) throw new Error(label + ' 必须是对象');
      const id = text(batch.id);
      if (!id) throw new Error(label + ' 缺少批次 ID');
      if (batchIds.has(id)) throw new Error('批次 ID 重复：' + id);
      batchIds.add(id);
      if (batch.recipeId !== null && batch.recipeId !== undefined) {
        const recipeId = text(batch.recipeId);
        if (!recipeId || !recipeIds.has(recipeId)) throw new Error('批次“' + id + '”引用了不存在的菜谱：' + String(batch.recipeId));
      }
      const recipeName = text(batch.recipeName);
      if (!recipeName) throw new Error('批次“' + id + '”缺少菜名快照');
      if (!validDateText(batch.date)) throw new Error('批次“' + id + '”日期无效');
      if (typeof batch.cookedAt !== 'string' || !batch.cookedAt.trim() || Number.isNaN(Date.parse(batch.cookedAt))) {
        throw new Error('批次“' + id + '”烹饪时间无效');
      }
      if (!Array.isArray(batch.requirements)) throw new Error('批次“' + id + '”缺少需求快照');
      batch.requirements.forEach(function (requirement, requirementIndex) {
        const requirementLabel = '批次“' + id + '”需求[' + requirementIndex + ']';
        if (!isPlainObject(requirement)) throw new Error(requirementLabel + ' 必须是对象');
        if (!text(requirement.name)) throw new Error(requirementLabel + ' 缺少名称');
        if (!text(requirement.unit)) throw new Error(requirementLabel + ' 缺少单位');
        if (!isNonNegativeInt(requirement.amount)) throw new Error(requirementLabel + ' 数量必须是非负千分位整数');
      });
      if (!Array.isArray(batch.deductions)) throw new Error('批次“' + id + '”缺少实扣快照');
      batch.deductions.forEach(function (deduction, deductionIndex) {
        const deductionLabel = '批次“' + id + '”实扣[' + deductionIndex + ']';
        if (!isPlainObject(deduction)) throw new Error(deductionLabel + ' 必须是对象');
        if (!text(deduction.name)) throw new Error(deductionLabel + ' 缺少名称');
        if (!text(deduction.unit)) throw new Error(deductionLabel + ' 缺少单位');
        if (!isNonNegativeInt(deduction.demand)) throw new Error(deductionLabel + ' 需求必须是非负千分位整数');
        if (!isNonNegativeInt(deduction.actual)) throw new Error(deductionLabel + ' 实扣必须是非负千分位整数');
        if (deduction.actual > deduction.demand) throw new Error(deductionLabel + ' 实扣不能超过需求');
        if (deduction.stockBefore !== undefined && !isNonNegativeInt(deduction.stockBefore)) throw new Error(deductionLabel + ' 扣前库存必须是非负千分位整数');
        if (deduction.stockAfter !== undefined && !isNonNegativeInt(deduction.stockAfter)) throw new Error(deductionLabel + ' 扣后库存必须是非负千分位整数');
      });
      if (batch.kcalPer100g !== undefined && batch.kcalPer100g !== null && !isNonNegativeInt(batch.kcalPer100g)) {
        throw new Error('批次“' + id + '”热量密度必须是非负千分位整数或 null');
      }
      if (batch.coverPhotoId !== null && batch.coverPhotoId !== undefined) {
        const photoId = text(batch.coverPhotoId);
        if (!photoId) throw new Error('批次“' + id + '”封面照片 ID 无效');
        referencedPhotos.add(photoId);
      }
    });

    const servingIds = new Set();
    raw.servings.forEach(function (serving, index) {
      const label = 'servings[' + index + ']';
      if (!isPlainObject(serving)) throw new Error(label + ' 必须是对象');
      const id = text(serving.id);
      if (!id) throw new Error(label + ' 缺少食用记录 ID');
      if (servingIds.has(id)) throw new Error('食用记录 ID 重复：' + id);
      servingIds.add(id);
      if (serving.batchId !== null && serving.batchId !== undefined) {
        const batchId = text(serving.batchId);
        if (!batchId || !batchIds.has(batchId)) throw new Error('食用记录“' + id + '”引用了不存在的批次：' + String(serving.batchId));
      }
      if (!text(serving.recipeName)) throw new Error('食用记录“' + id + '”缺少菜名快照');
      if (!validDateText(serving.date)) throw new Error('食用记录“' + id + '”日期无效');
      if (serving.weight !== null && serving.weight !== undefined && !isNonNegativeInt(serving.weight)) {
        throw new Error('食用记录“' + id + '”重量必须是非负千分位整数或 null');
      }
      if (serving.kcal !== null && serving.kcal !== undefined && !isNonNegativeInt(serving.kcal)) {
        throw new Error('食用记录“' + id + '”热量必须是非负千分位整数或 null');
      }
      const weight = serving.weight === undefined ? null : serving.weight;
      const kcal = serving.kcal === undefined ? null : serving.kcal;
      if (['weight', 'manual', 'unfilled'].indexOf(serving.source) < 0) throw new Error('食用记录“' + id + '”热量来源无效');
      if (serving.source === 'unfilled' && kcal !== null) throw new Error('未填食用记录的热量必须为空');
      if (serving.source === 'weight' && (weight === null || kcal === null)) throw new Error('重量换算记录必须同时填写重量与热量');
      if (serving.source === 'manual' && kcal === null) throw new Error('手动总热量记录必须填写热量');
    });

    if (raw.meals !== undefined) {
      if (!Array.isArray(raw.meals)) throw new Error('data.json 的 meals 必须是数组');
      const mealIds = new Set();
      raw.meals.forEach(function (meal, index) {
        const label = 'meals[' + index + ']';
        if (!isPlainObject(meal)) throw new Error(label + ' 必须是对象');
        const id = text(meal.id);
        if (!id) throw new Error(label + ' 缺少记录 ID');
        if (mealIds.has(id)) throw new Error('热量记录 ID 重复：' + id);
        mealIds.add(id);
        if (meal.recipeId !== null && meal.recipeId !== undefined) {
          const recipeId = text(meal.recipeId);
          if (!recipeId || !recipeIds.has(recipeId)) throw new Error('热量记录“' + id + '”引用了不存在的菜谱：' + String(meal.recipeId));
        }
        if (!text(meal.recipeName)) throw new Error('热量记录“' + id + '”缺少菜名快照');
        if (!validDateText(meal.date)) throw new Error('热量记录“' + id + '”日期无效');
        if (typeof meal.cookedAt !== 'string' || !meal.cookedAt.trim() || Number.isNaN(Date.parse(meal.cookedAt))) {
          throw new Error('热量记录“' + id + '”时间无效');
        }
        if (meal.kcal !== null && !isNonNegativeInt(meal.kcal)) throw new Error('热量记录“' + id + '”热量必须是非负千分位整数');
        if (meal.ingredients !== undefined) {
          if (!Array.isArray(meal.ingredients)) throw new Error('热量记录“' + id + '”原料快照必须是数组');
          meal.ingredients.forEach(function (ingredient, ingredientIndex) {
            const ingredientLabel = '热量记录“' + id + '”原料[' + ingredientIndex + ']';
            if (!isPlainObject(ingredient)) throw new Error(ingredientLabel + ' 必须是对象');
            if (!text(ingredient.name)) throw new Error(ingredientLabel + ' 缺少名称');
            if (!text(ingredient.unit)) throw new Error(ingredientLabel + ' 缺少单位');
            if (!isNonNegativeInt(ingredient.amount)) throw new Error(ingredientLabel + ' 用量必须是非负千分位整数');
          });
        }
      });
    }

    if (raw.health !== undefined && root.HCF?.domain?.health && !root.HCF.domain.health.validData(raw.health)) {
      throw new Error('个人手账数据不完整，请检查备份');
    }
    const goal = raw.goal;
    if (typeof goal.enabled !== 'boolean') throw new Error('每日目标 enabled 必须是布尔值');
    if (goal.kcal !== null && goal.kcal !== undefined && !isNonNegativeInt(goal.kcal)) {
      throw new Error('每日目标热量必须是非负千分位整数或 null');
    }
    if (goal.enabled && !isNonNegativeInt(goal.kcal)) throw new Error('开启每日目标时必须填写非负整数 kcal');

    const shoppingIds = new Set();
    raw.shopping.forEach(function (item, index) {
      const label = 'shopping[' + index + ']';
      if (!isPlainObject(item)) throw new Error(label + ' 必须是对象');
      const id = text(item.id);
      if (!id) throw new Error(label + ' 缺少购物项 ID');
      if (shoppingIds.has(id)) throw new Error('购物项 ID 重复：' + id);
      shoppingIds.add(id);
      if (!text(item.name)) throw new Error(label + ' 缺少购物项名称');
      if (!text(item.unit)) throw new Error('购物项“' + text(item.name) + '”缺少单位');
      if (!isNonNegativeInt(item.amount)) throw new Error('购物项“' + text(item.name) + '”数量必须是非负千分位整数');
      if (!Array.isArray(item.sources) || item.sources.some(function (sourceName) { return typeof sourceName !== 'string'; })) {
        throw new Error('购物项“' + text(item.name) + '”来源必须是文本数组');
      }
      ['checked', 'manual', 'invalid'].forEach(function (flag) {
        if (typeof item[flag] !== 'boolean') throw new Error('购物项“' + text(item.name) + '”字段 ' + flag + ' 必须是布尔值');
      });
      if (item.invalidReason !== null && item.invalidReason !== undefined && typeof item.invalidReason !== 'string') {
        throw new Error('购物项“' + text(item.name) + '”失效原因必须是文本或 null');
      }
    });

    const prefs = raw.prefs;
    if (!Array.isArray(prefs.favorites)) throw new Error('prefs.favorites 必须是数组');
    if (!Array.isArray(prefs.recipeOrder)) throw new Error('prefs.recipeOrder 必须是数组');
    if (!isPlainObject(prefs.cart)) throw new Error('prefs.cart 必须是对象');
    prefs.favorites.forEach(function (recipeId) {
      if (typeof recipeId !== 'string' || !recipeIds.has(recipeId)) throw new Error('收藏引用了不存在的菜谱：' + String(recipeId));
    });
    prefs.recipeOrder.forEach(function (recipeId) {
      if (typeof recipeId !== 'string' || !recipeIds.has(recipeId)) throw new Error('菜谱顺序引用了不存在的菜谱：' + String(recipeId));
    });
    Object.keys(prefs.cart).forEach(function (recipeId) {
      if (!recipeIds.has(recipeId)) throw new Error('视觉购物车引用了不存在的菜谱：' + recipeId);
      if (!Number.isSafeInteger(prefs.cart[recipeId]) || prefs.cart[recipeId] <= 0) {
        throw new Error('视觉购物车份数必须是正整数：' + recipeId);
      }
    });
    if (prefs.unitWeights !== undefined && (!isPlainObject(prefs.unitWeights) ||
      Object.entries(prefs.unitWeights).some(([key, value]) => key.length > 256 || !Number.isFinite(value) || value <= 0 || value > 999999))) {
      throw new Error('原材料单位换算值无效');
    }
    if (prefs.cookDraft !== undefined) {
      if (!isPlainObject(prefs.cookDraft)) throw new Error('prefs.cookDraft 必须是对象');
      Object.keys(prefs.cookDraft).forEach(function (recipeId) {
        if (!recipeIds.has(recipeId)) throw new Error('做饭草稿引用了不存在的菜谱：' + recipeId);
        const draft = prefs.cookDraft[recipeId];
        if (!isPlainObject(draft)) throw new Error('做饭草稿“' + recipeId + '”必须是对象');
        if (draft.checked !== undefined && typeof draft.checked !== 'boolean') throw new Error('做饭草稿“' + recipeId + '”勾选状态必须是布尔值');
        if (draft.kcalTouched !== undefined && typeof draft.kcalTouched !== 'boolean') throw new Error('做饭草稿“' + recipeId + '”热量编辑标记必须是布尔值');
        if (draft.kcal !== null && draft.kcal !== undefined && !isNonNegativeInt(draft.kcal)) {
          throw new Error('做饭草稿“' + recipeId + '”热量必须是非负千分位整数或 null');
        }
        if (draft.ingredients !== undefined) {
          if (!Array.isArray(draft.ingredients)) throw new Error('做饭草稿“' + recipeId + '”原料必须是数组');
          draft.ingredients.forEach(function (ingredient, ingredientIndex) {
            if (!isPlainObject(ingredient) || !text(ingredient.name) || !text(ingredient.unit) || (ingredient.amount !== null && !isNonNegativeInt(ingredient.amount))) {
              throw new Error('做饭草稿“' + recipeId + '”原料[' + ingredientIndex + '] 无效');
            }
          });
        }
      });
    }
    if (prefs.plans !== undefined && (!Array.isArray(prefs.plans) ||
        prefs.plans.some(p => !isPlainObject(p) || !text(p.id) || !text(p.name) ||
          p.name.length > 120 || (p.completed !== '' && !validDateText(p.completed))) ||
        new Set(prefs.plans.map(p => p.id)).size !== prefs.plans.length)) throw new Error('今日计划数据无效');
    if (prefs.checks !== undefined) {
      if (!isPlainObject(prefs.checks)) throw new Error('prefs.checks 必须是对象');
      ['favorites', 'cartPrepared', 'me'].forEach(function (key) {
        if (prefs.checks[key] !== undefined) {
          if (!Array.isArray(prefs.checks[key]) || prefs.checks[key].some(function (value) { return typeof value !== 'string'; })) {
            throw new Error('prefs.checks.' + key + ' 必须是文本数组');
          }
        }
      });
    }
    if (prefs.ui !== undefined) {
      if (!isPlainObject(prefs.ui)) throw new Error('prefs.ui 必须是对象');
      if (prefs.ui.defaultUnit !== undefined && !text(prefs.ui.defaultUnit)) throw new Error('prefs.ui.defaultUnit 必须是非空文本');
    }
    return { ok: true, recipeIds: recipeIds, referencedPhotos: referencedPhotos };
  }

  function validateModel(model) {
    try {
      return validateBackupModel(model);
    } catch (error) {
      return fail(error.code || errorCode(error.message || ''), error.message || '当前数据校验失败');
    }
  }

  function buildBackup(model, photoRecords) {
    const active = activeZip();
    if (!active) return fail('ZIP_UNAVAILABLE', 'ZIP 模块尚未加载');
    const checked = validateModel(model);
    if (!checked.ok) return checked;

    const recordsById = new Map();
    (Array.isArray(photoRecords) ? photoRecords : []).forEach(function (record) {
      if (!record || typeof record.id !== 'string' || !record.id) return;
      recordsById.set(record.id, record);
    });
    const referencedIds = referencedPhotoIds(model);
    const photoMeta = [];
    const photoEntries = [];
    for (const id of referencedIds) {
      const record = recordsById.get(id);
      if (!record) return fail('PHOTO_MISSING', '缺少封面照片或菜品缩略图，无法导出完整备份：' + id);
      let bytes;
      try {
        bytes = record.bytes instanceof Uint8Array ? record.bytes.slice() : new Uint8Array(record.bytes);
      } catch (_) {
        bytes = null;
      }
      if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
          bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
        return fail('PHOTO_INVALID', '封面照片文件损坏：' + id);
      }
      const type = record.type || 'image/jpeg';
      if (type !== 'image/jpeg') return fail('PHOTO_INVALID', '封面照片必须是 JPEG：' + id);
      const file = PHOTO_PREFIX + id + '.jpg';
      photoMeta.push({
        id: id,
        file: file,
        type: type,
        width: isNonNegativeInt(record.width) ? record.width : 0,
        height: isNonNegativeInt(record.height) ? record.height : 0,
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString()
      });
      photoEntries.push({ name: file, data: bytes });
    }

    const data = {
      version: BACKUP_VERSION,
      recipes: clone(model.recipes),
      pantry: clone(model.pantry),
      batches: clone(model.batches),
      servings: clone(model.servings),
      meals: clone(model.meals || []),
      ...(model.health ? {health:clone(model.health)} : {}),
      goal: clone(model.goal),
      shopping: clone(model.shopping),
      prefs: clone(model.prefs)
    };
    const counts = countModel(data, photoMeta.length);
    const manifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      app: '胡闹厨房',
      exportedAt: new Date().toISOString(),
      counts: counts,
      photos: photoMeta
    };
    let bytes;
    try {
      bytes = active.create([
        { name: MANIFEST_FILE, data: JSON.stringify(manifest, null, 2) },
        { name: DATA_FILE, data: JSON.stringify(data, null, 2) }
      ].concat(photoEntries));
    } catch (error) {
      return fail('ZIP_WRITE_FAILED', error.message || '生成 ZIP 失败');
    }
    return {
      ok: true,
      bytes: bytes,
      manifest: manifest,
      data: data,
      stats: counts,
      filename: filenameFor(new Date())
    };
  }

  async function bytesFromPhotoRecord(record) {
    if (!record) return null;
    if (record.bytes instanceof Uint8Array) return record.bytes.slice();
    if (record.bytes && typeof record.bytes === 'object') {
      try { return new Uint8Array(record.bytes).slice(); } catch (_) { return null; }
    }
    const blob = record.blob;
    if (!blob) return null;
    if (typeof blob.arrayBuffer === 'function') {
      try { return new Uint8Array(await blob.arrayBuffer()); } catch (_) { return null; }
    }
    return null;
  }

  async function prepareExport(model, files) {
    const current = model || (root.HCF && root.HCF.store ? root.HCF.store.get() : null);
    const validation = validateModel(current);
    if (!validation.ok) return validation;
    const ids = referencedPhotoIds(current);
    const records = [];
    for (const id of ids) {
      let record = null;
      if (files && typeof files.getPhoto === 'function') {
        record = await files.getPhoto(id);
      } else if (files && typeof files.getAllPhotos === 'function') {
        const all = await files.getAllPhotos();
        record = (all || []).find(function (item) { return item && item.id === id; }) || null;
      }
      if (!record) return fail('PHOTO_MISSING', '缺少封面照片或菜品缩略图，无法导出完整备份：' + id);
      const bytes = await bytesFromPhotoRecord(record);
      if (!bytes) return fail('PHOTO_INVALID', '封面照片文件无法读取：' + id);
      records.push({
        id: id,
        bytes: bytes,
        type: record.type || (record.blob && record.blob.type) || 'image/jpeg',
        width: record.width,
        height: record.height,
        createdAt: record.createdAt
      });
    }
    return buildBackup(current, records);
  }

  async function exportBackup(model, files) {
    const prepared = await prepareExport(model, files);
    if (!prepared.ok) return prepared;
    if (!files || typeof files.exportFile !== 'function') return fail('EXPORT_UNAVAILABLE', '文件导出适配器不可用');
    try {
      const blob = typeof Blob !== 'undefined'
        ? new Blob([prepared.bytes], { type: 'application/zip' })
        : prepared.bytes;
      await files.exportFile(prepared.filename, blob);
    } catch (error) {
      return fail('EXPORT_FAILED', '导出失败：' + (error && error.message ? error.message : String(error)));
    }
    return {
      ok: true,
      filename: prepared.filename,
      manifest: prepared.manifest,
      stats: prepared.stats
    };
  }

  function looksLikeJson(bytes) {
    let index = 0;
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) index = 3;
    while (index < bytes.length) {
      const byte = bytes[index];
      if (byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09) index += 1;
      else break;
    }
    return index < bytes.length && (bytes[index] === 0x7b || bytes[index] === 0x5b);
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(input);
      const binary = unescape(encodeURIComponent(input));
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return bytes;
    }
    return null;
  }

  function validPhotoId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 80 && /^[A-Za-z0-9._-]+$/.test(id) && id !== '.' && id !== '..';
  }

  function isJpeg(bytes) {
    return Boolean(bytes && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 &&
      bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9);
  }

  function parseBackup(input) {
    const active = activeZip();
    if (!active) return fail('ZIP_UNAVAILABLE', 'ZIP 模块尚未加载');
    if (isPlainObject(input)) {
      return fail('OLD_JSON', '检测到旧版 JSON 备份，当前仅支持版本 1 或 2 ZIP 备份。');
    }
    const bytes = toBytes(input);
    if (!bytes) return fail('INVALID_INPUT', '备份文件内容无法读取');
    if (looksLikeJson(bytes)) {
      return fail('OLD_JSON', '检测到旧版 JSON 备份，当前仅支持版本 1 或 2 ZIP 备份。');
    }
    const parsedZip = active.parse(bytes);
    if (!parsedZip.ok) return parsedZip;
    const map = parsedZip.map;
    if (!map[MANIFEST_FILE]) {
      return fail('UNSUPPORTED_VERSION', '备份缺少 manifest.json，可能是旧版本备份；当前仅支持版本 1 或 2 ZIP 备份。');
    }
    if (!map[DATA_FILE]) return fail('ZIP_STRUCTURE', '备份 ZIP 缺少 data.json');

    let manifest;
    try {
      manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(map[MANIFEST_FILE].data));
    } catch (_) {
      return fail('INVALID_MANIFEST', 'manifest.json 不是有效的 JSON');
    }
    if (!isPlainObject(manifest)) return fail('INVALID_MANIFEST', 'manifest.json 顶层必须是对象');
    if (manifest.format !== BACKUP_FORMAT) return fail('INVALID_MANIFEST', '备份格式标识无效，不是胡闹厨房备份');
    if (SUPPORTED_VERSIONS.indexOf(manifest.version) < 0) {
      return fail('UNSUPPORTED_VERSION', '不支持的备份版本：' + String(manifest.version) + '（当前支持版本 1 或 2）');
    }
    if (typeof manifest.exportedAt !== 'string' || Number.isNaN(Date.parse(manifest.exportedAt))) {
      return fail('INVALID_MANIFEST', 'manifest.json 导出时间无效');
    }
    if (!Array.isArray(manifest.photos)) return fail('INVALID_MANIFEST', 'manifest.json 缺少照片清单');

    const photoMetaById = new Map();
    const expectedPhotoNames = new Set();
    for (const meta of manifest.photos) {
      if (!isPlainObject(meta) || !validPhotoId(meta.id)) return fail('INVALID_MANIFEST', 'manifest.json 含无效照片 ID');
      if (photoMetaById.has(meta.id)) return fail('INVALID_MANIFEST', 'manifest.json 照片 ID 重复：' + meta.id);
      const expectedFile = PHOTO_PREFIX + meta.id + '.jpg';
      if (meta.file !== expectedFile) return fail('INVALID_MANIFEST', '照片路径不符合约定：' + String(meta.file));
      if (meta.type !== undefined && meta.type !== 'image/jpeg') return fail('PHOTO_INVALID', '照片格式不受支持：' + meta.id);
      if (meta.width !== undefined && !isNonNegativeInt(meta.width)) return fail('INVALID_MANIFEST', '照片宽度无效：' + meta.id);
      if (meta.height !== undefined && !isNonNegativeInt(meta.height)) return fail('INVALID_MANIFEST', '照片高度无效：' + meta.id);
      if (meta.createdAt !== undefined && typeof meta.createdAt !== 'string') return fail('INVALID_MANIFEST', '照片创建时间无效：' + meta.id);
      photoMetaById.set(meta.id, meta);
      expectedPhotoNames.add(expectedFile);
    }

    let structureIssue = '';
    parsedZip.entries.forEach(function (entry) {
      if (structureIssue || entry.name === MANIFEST_FILE || entry.name === DATA_FILE) return;
      if (!entry.name.startsWith(PHOTO_PREFIX)) {
        structureIssue = 'ZIP 包含未识别的文件：' + entry.name;
        return;
      }
      if (!expectedPhotoNames.has(entry.name)) structureIssue = 'ZIP 包含未登记的照片文件：' + entry.name;
    });
    if (structureIssue) return fail('ZIP_STRUCTURE', structureIssue);

    let data;
    try {
      data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(map[DATA_FILE].data));
    } catch (_) {
      return fail('INVALID_DATA', 'data.json 不是有效的 JSON');
    }
    let checked;
    try {
      checked = validateBackupModel(data);
    } catch (error) {
      return fail(error.code || errorCode(error.message || ''), error.message || 'data.json 校验失败');
    }
    if (!checked.ok) return checked;

    const referenced = checked.referencedPhotos;
    for (const id of referenced) {
      if (!photoMetaById.has(id)) return fail('PHOTO_MISSING', '备份缺少封面照片或菜品缩略图：' + id);
    }
    for (const meta of manifest.photos) {
      if (!referenced.has(meta.id)) return fail('PHOTO_UNUSED', '备份包含未引用的照片：' + meta.id);
    }

    const photos = [];
    for (const meta of manifest.photos) {
      const entry = map[meta.file];
      if (!entry) return fail('PHOTO_MISSING', '备份不完整，缺少照片文件：' + meta.file);
      const photoBytes = entry.data.slice();
      if (!isJpeg(photoBytes)) return fail('PHOTO_INVALID', '照片文件损坏：' + meta.id);
      photos.push({
        id: meta.id,
        bytes: photoBytes,
        type: 'image/jpeg',
        width: isNonNegativeInt(meta.width) ? meta.width : 0,
        height: isNonNegativeInt(meta.height) ? meta.height : 0,
        createdAt: typeof meta.createdAt === 'string' ? meta.createdAt : new Date().toISOString()
      });
    }

    const actualCounts = countModel(data, photos.length);
    if (manifest.counts !== undefined) {
      if (!isPlainObject(manifest.counts)) return fail('INVALID_MANIFEST', 'manifest.json 统计字段无效');
      for (const key of COUNT_KEYS) {
        if (manifest.counts[key] !== undefined && manifest.counts[key] !== actualCounts[key]) {
          return fail('INVALID_MANIFEST', 'manifest.json 条目数量与 data.json 不一致：' + key);
        }
      }
    }

    return {
      ok: true,
      model: clone(data),
      photos: photos,
      manifest: manifest,
      stats: actualCounts
    };
  }

  function makePhotoRecords(photos) {
    return (photos || []).map(function (photo) {
      const bytes = photo.bytes instanceof Uint8Array ? photo.bytes.slice() : new Uint8Array(photo.bytes);
      return {
        id: photo.id,
        blob: typeof Blob !== 'undefined' ? new Blob([bytes], { type: photo.type || 'image/jpeg' }) : bytes,
        type: photo.type || 'image/jpeg',
        width: photo.width || 0,
        height: photo.height || 0,
        createdAt: photo.createdAt || new Date().toISOString()
      };
    });
  }

  async function applyImport(prepared, options) {
    const opts = options || {};
    const store = opts.store || (root.HCF && root.HCF.store);
    const files = opts.files || (root.HCF && root.HCF.files);
    if (!prepared || !prepared.ok) return prepared || fail('INVALID_IMPORT', '导入数据无效');
    if (!store || typeof store.get !== 'function' || typeof store.replace !== 'function') {
      return fail('STORE_UNAVAILABLE', '数据存储不可用');
    }
    if (!files || typeof files.replacePhotos !== 'function') return fail('FILES_UNAVAILABLE', '照片存储不可用');
    let previousPhotos;
    try {
      if (typeof files.getAllPhotos !== 'function') throw new Error('缺少照片读取接口');
      previousPhotos = await files.getAllPhotos();
    } catch (error) {
      return fail('SNAPSHOT_FAILED', '无法读取当前照片，导入已取消：' + (error && error.message ? error.message : String(error)));
    }
    const previousModel = clone(store.get());
    let photosTouched = false;
    let modelTouched = false;
    try {
      photosTouched = true;
      await files.replacePhotos(makePhotoRecords(prepared.photos));
      modelTouched = true;
      store.replace(clone(prepared.model));
      return { ok: true, manifest: prepared.manifest, stats: prepared.stats };
    } catch (error) {
      let rollbackError = null;
      if (photosTouched) {
        try { await files.replacePhotos(previousPhotos || []); } catch (rollback) { rollbackError = rollback; }
      }
      if (modelTouched) {
        try { store.replace(previousModel); } catch (rollback) { rollbackError = rollbackError || rollback; }
      }
      return {
        ok: false,
        code: 'APPLY_FAILED',
        error: '导入失败，已保留原数据：' + (error && error.message ? error.message : String(error)),
        rollbackError: rollbackError ? String(rollbackError.message || rollbackError) : null
      };
    }
  }

  return Object.freeze({
    owner: 'W5',
    ready: true,
    BACKUP_VERSION: BACKUP_VERSION,
    BACKUP_FORMAT: BACKUP_FORMAT,
    PRIVACY_NOTICE: PRIVACY_NOTICE,
    COUNT_KEYS: COUNT_KEYS,
    ensureZip: ensureZip,
    counts: countModel,
    referencedPhotoIds: referencedPhotoIds,
    filenameFor: filenameFor,
    validateModel: validateModel,
    buildBackup: buildBackup,
    prepareExport: prepareExport,
    exportBackup: exportBackup,
    parseBackup: parseBackup,
    applyImport: applyImport
  });
});
