(function (root, factory) {
  'use strict';
  const decimal = (root.HCF && root.HCF.decimal) || (typeof require === 'function' ? require('../core/decimal.js') : null);
  const api = factory(decimal);
  root.HCF = root.HCF || {};
  if (typeof root.HCF.registerModule === 'function') root.HCF.registerModule('domain.match', api);
  else root.HCF.domain = Object.assign(root.HCF.domain || {}, { match: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (decimal) {
  'use strict';

  function trim(value) {
    return String(value == null ? '' : value).trim();
  }

  function pantryList(model) {
    return model && Array.isArray(model.pantry) ? model.pantry : [];
  }

  function recipeList(model) {
    return model && Array.isArray(model.recipes) ? model.recipes : [];
  }

  function findExact(model, name, unit) {
    const targetName = trim(name);
    const targetUnit = trim(unit);
    return pantryList(model).find(function (item) {
      return trim(item.name) === targetName && trim(item.unit) === targetUnit;
    }) || null;
  }

  function findSameName(model, name) {
    const targetName = trim(name);
    return pantryList(model).find(function (item) {
      return trim(item.name) === targetName;
    }) || null;
  }

  function evaluateIngredient(model, ingredient) {
    const source = ingredient || {};
    const name = trim(source.name);
    const unit = trim(source.unit);
    const required = Number.isSafeInteger(source.amount) && source.amount > 0 ? source.amount : 0;
    if (required === 0 && name) {
      const available = pantryList(model).some(item => item.name === name && (item.staple || item.amount > 0));
      return { name, unit, required, available: null, shortage: 0, missing: !available,
        status: available ? 'enough' : 'missing', message: available ? '已有' : '暂无库存' };
    }
    const exact = findExact(model, name, unit);
    if (exact && exact.staple) {
      return {
        name: name,
        unit: unit,
        required: required,
        available: Number.isSafeInteger(exact.amount) ? exact.amount : null,
        shortage: 0,
        missing: false,
        status: 'exempt',
        pantryUnit: unit,
        message: '常备豁免'
      };
    }
    if (exact) {
      const available = Number.isSafeInteger(exact.amount) ? exact.amount : 0;
      if (decimal.compare(available, required) >= 0) {
        return {
          name: name,
          unit: unit,
          required: required,
          available: available,
          shortage: 0,
          missing: false,
          status: 'enough',
          pantryUnit: unit,
          message: '足够'
        };
      }
      const shortage = decimal.sub(required, available);
      return {
        name: name,
        unit: unit,
        required: required,
        available: available,
        shortage: shortage,
        missing: true,
        status: 'shortage',
        pantryUnit: unit,
        message: '缺 ' + decimal.format(shortage) + ' ' + unit
      };
    }
    const sameName = findSameName(model, name);
    if (sameName) {
      const existingUnit = trim(sameName.unit);
      return {
        name: name,
        unit: unit,
        required: required,
        available: null,
        shortage: required,
        missing: true,
        status: 'unit_mismatch',
        pantryUnit: existingUnit,
        message: '单位不一致（需要 ' + decimal.format(required) + ' ' + unit + '，库存为 ' + existingUnit + '）'
      };
    }
    return {
      name: name,
      unit: unit,
      required: required,
      available: 0,
      shortage: required,
      missing: true,
      status: 'missing',
      pantryUnit: null,
      message: '缺 ' + decimal.format(required) + ' ' + unit
    };
  }

  function analyzeRecipe(model, recipe) {
    const source = recipe || {};
    const ingredients = Array.isArray(source.ingredients) ? source.ingredients : [];
    const base = {
      recipeId: source.id || null,
      recipeName: trim(source.name),
      recipe: source,
      checks: [],
      missing: [],
      missingCount: 0,
      tier: 'hidden',
      status: 'hidden',
      noIngredients: false
    };
    if (!ingredients.length) {
      return Object.assign(base, { noIngredients: true });
    }
    const checks = ingredients.map(function (item) { return evaluateIngredient(model, item); });
    const missing = checks.filter(function (item) { return item.missing; }).map(function (item) {
      return {
        name: item.name,
        unit: item.unit,
        required: item.required,
        available: item.available,
        shortage: item.shortage,
        reason: item.status,
        pantryUnit: item.pantryUnit,
        message: item.message
      };
    });
    let tier = 'hidden';
    if (missing.length === 0) tier = 'complete';
    else if (missing.length <= 2) tier = 'partial';
    return Object.assign(base, {
      checks: checks,
      missing: missing,
      missingCount: missing.length,
      tier: tier,
      status: tier
    });
  }

  function classify(model) {
    const complete = [];
    const partial = [];
    const hidden = [];
    recipeList(model).forEach(function (recipe) {
      const analysis = analyzeRecipe(model, recipe);
      if (analysis.tier === 'complete') complete.push(analysis);
      else if (analysis.tier === 'partial') partial.push(analysis);
      else hidden.push(analysis);
    });
    return { complete: complete, partial: partial, hidden: hidden };
  }

  function pickRecommendation(model, options) {
    const opts = options || {};
    const pool = classify(model).complete;
    if (!pool.length) return null;
    let candidates = pool;
    if (opts.excludeId) {
      const filtered = pool.filter(function (item) { return item.recipeId !== opts.excludeId; });
      if (filtered.length) candidates = filtered;
    }
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    let random = Number(rng());
    if (!Number.isFinite(random) || random < 0) random = 0;
    if (random >= 1) random = 0.999999999;
    const index = Math.floor(random * candidates.length);
    return candidates[index];
  }

  function shortageMessage(shortages) {
    return (shortages || []).map(function (item) {
      const demand = item.demand !== undefined ? item.demand : item.required;
      if (item.reason === 'unit_mismatch') {
        return '单位不一致：' + item.name + '（需要 ' + decimal.format(demand) + ' ' + item.unit + '，库存为 ' + item.pantryUnit + '）';
      }
      return '缺 ' + decimal.format(item.shortage) + ' ' + item.unit + item.name;
    }).join('；');
  }

  return Object.freeze({
    owner: 'W2',
    ready: true,
    evaluateIngredient: evaluateIngredient,
    analyzeRecipe: analyzeRecipe,
    classify: classify,
    pickRecommendation: pickRecommendation,
    shortageMessage: shortageMessage
  });
});
