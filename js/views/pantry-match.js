(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mode = 'inventory';
  let mounted = false;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function kcalText(recipe) {
    return HCF.domain.intake.per100Text(recipe);
  }

  function metaText(recipe) {
    return kcalText(recipe) + ' · ' + ((recipe.ingredients || []).length) + ' 种原料';
  }

  function ingredientNames(recipe) {
    return (recipe.ingredients || []).map(function (item) { return item.name; }).join(' · ');
  }

  function applyMode() {
    if (typeof document === 'undefined') return;
    const view = $('view-pantry');
    if (view) view.classList.toggle('w2-pantry-cancook', mode === 'canCook');
  }

  function completeCard(analysis) {
    const recipe = analysis.recipe;
    return '<article class="w2-recipe-card w2-complete-card" data-w2-recipe-id="' + esc(analysis.recipeId) + '">' +
      '<div class="w2-recipe-head"><h4>' + esc(analysis.recipeName) + '</h4><span class="w2-badge w2-badge-complete">完全能做</span></div>' +
      '<p class="w2-recipe-meta">' + esc(metaText(recipe)) + '</p>' +
      '<p class="w2-recipe-ingredients">' + esc(ingredientNames(recipe)) + '</p>' +
      '<button type="button" class="primary-btn w2-start-btn" data-w2-start-cook="' + esc(analysis.recipeId) + '">开始做菜</button>' +
      '</article>';
  }

  function partialCard(analysis) {
    const recipe = analysis.recipe;
    const missing = analysis.missing.map(function (item) {
      const mismatch = item.reason === 'unit_mismatch';
      return '<li class="' + (mismatch ? 'w2-unit-mismatch' : '') + '"><strong>' + esc(item.name) + '</strong><span>' + esc(item.message) + '</span></li>';
    }).join('');
    return '<article class="w2-recipe-card w2-partial-card" data-w2-recipe-id="' + esc(analysis.recipeId) + '">' +
      '<div class="w2-recipe-head"><h4>' + esc(analysis.recipeName) + '</h4><span class="w2-badge w2-badge-partial">缺 ' + analysis.missingCount + ' 样</span></div>' +
      '<p class="w2-recipe-meta">' + esc(metaText(recipe)) + '</p>' +
      '<ul class="w2-missing-list">' + missing + '</ul>' +
      '</article>';
  }

  function renderCanCook(result) {
    const completeEmpty = '<div class="w2-empty-box"><strong>还没有完全能做的菜</strong><p>去小菜园补库存，或者写一道新菜。</p>' +
      '<div class="w2-empty-actions"><button type="button" class="ghost-btn" data-w2-empty-stock>去补库存</button><button type="button" class="ghost-btn" data-w2-empty-add-recipe>去加菜谱</button></div></div>';
    const partialEmpty = '<p class="w2-empty-line">暂时没有只差一两样的菜。</p>';
    return '<div class="w2-cancook-panel">' +
      '<section class="w2-tier w2-tier-complete"><div class="w2-tier-head"><h3>完全能做</h3><span>' + result.complete.length + ' 道</span></div>' +
      (result.complete.length ? result.complete.map(completeCard).join('') : completeEmpty) +
      '</section>' +
      '<section class="w2-tier w2-tier-partial"><div class="w2-tier-head"><h3>只缺 1–2 样</h3><span>' + result.partial.length + ' 道</span></div>' +
      (result.partial.length ? result.partial.map(partialCard).join('') : partialEmpty) +
      '</section>' +
      '</div>';
  }

  function renderSlot(host, context) {
    const model = (context && context.model) || store.get();
    const result = HCF.domain.match.classify(model);
    const active = mode === 'canCook' ? 'canCook' : 'inventory';
    let html = '<div class="w2-pantry-top">' +
      '<div class="w2-switch" role="tablist" aria-label="小菜园视图切换">' +
      '<button type="button" role="tab" aria-selected="' + (active === 'inventory') + '" class="' + (active === 'inventory' ? 'active' : '') + '" data-w2-pantry-tab="inventory">食材库存</button>' +
      '<button type="button" role="tab" aria-selected="' + (active === 'canCook') + '" class="' + (active === 'canCook' ? 'active' : '') + '" data-w2-pantry-tab="canCook">能做什么</button>' +
      '</div>';
    if (active === 'inventory') {
      html += '<p class="w2-cancook-summary">完全能做 <b>' + result.complete.length + '</b> 道 · 只缺 1–2 样 <b>' + result.partial.length + '</b> 道' +
        '<button type="button" class="w2-inline-link" data-w2-open-cancook>看看能做什么 →</button></p>';
    }
    html += '</div>';
    if (active === 'canCook') html += renderCanCook(result);
    host.innerHTML = html;
    applyMode();
    return null;
  }

  function setMode(next) {
    mode = next === 'canCook' ? 'canCook' : 'inventory';
    applyMode();
    HCF.slots.render('pantry.canCook', HCF.app && HCF.app.context ? HCF.app.context() : null);
  }

  function mount() {
    applyMode();
    if (mounted || typeof document === 'undefined') return;
    const host = document.querySelector('[data-slot="pantry.canCook"]');
    if (!host) return;
    host.addEventListener('click', function (event) {
      const tab = event.target.closest('[data-w2-pantry-tab]');
      if (tab) {
        setMode(tab.dataset.w2PantryTab);
        return;
      }
      if (event.target.closest('[data-w2-open-cancook]') || event.target.closest('[data-w2-empty-stock]')) {
        setMode('canCook');
        return;
      }
      if (event.target.closest('[data-w2-empty-add-recipe]')) {
        HCF.router.go('recipes');
        return;
      }
      const start = event.target.closest('[data-w2-start-cook]');
      if (start) {
        const recipe = store.util.findRecipe(store.get(), start.dataset.w2StartCook);
        if (!recipe) return;
        if (HCF.views.kitchen) HCF.views.kitchen.addDish(recipe.id, start);
        HCF.router.go('cook');
      }
    });
    mounted = true;
  }

  function render() {
    applyMode();
  }

  HCF.slots.register('pantry.canCook', renderSlot, { owner: 'W2', priority: 0 });
  HCF.registerModule('views.pantryMatch', {
    owner: 'W2',
    mount: mount,
    render: render,
    setMode: setMode,
    getMode: function () { return mode; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
