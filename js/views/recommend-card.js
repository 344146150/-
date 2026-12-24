(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;

  let currentId = null;
  let mounted = false;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function kcalText(recipe) {
    if (!recipe || recipe.kcalPer100g === null || recipe.kcalPer100g === undefined) return '未填';
    return decimal.format(recipe.kcalPer100g) + ' 千卡/100克';
  }

  function foodArt(recipe) {
    if (HCF.views.home && typeof HCF.views.home.foodArt === 'function') return HCF.views.home.foodArt(recipe.art);
    return '<img data-asset="dish-stirfry" src="assets/dish-stirfry.png" alt="">';
  }

  function renderSlot(host, context) {
    const model = (context && context.model) || store.get();
    const pool = HCF.domain.match.classify(model).complete;
    let chosen = pool.find(function (item) { return item.recipeId === currentId; }) || null;
    if (!chosen) {
      chosen = HCF.domain.match.pickRecommendation(model);
      currentId = chosen ? chosen.recipeId : null;
    }
    if (!chosen) {
      host.innerHTML = '<section class="w2-recommend-card w2-recommend-empty">' +
        '<div class="w2-recommend-head"><h3>今天做什么</h3><span class="w2-badge w2-badge-empty">暂无推荐</span></div>' +
        '<p class="w2-recommend-empty-text">今天还没有完全能做的菜。先去补点库存，或者写一道新菜吧。</p>' +
        '<div class="w2-empty-actions"><button type="button" class="ghost-btn" data-w2-rec-stock>去补库存</button><button type="button" class="ghost-btn" data-w2-rec-recipes>去加菜谱</button></div>' +
        '</section>';
      return null;
    }
    const recipe = chosen.recipe;
    host.innerHTML = '<section class="w2-recommend-card">' +
      '<div class="w2-recommend-head"><h3>今天做什么</h3><span class="w2-badge w2-badge-complete">完全能做</span></div>' +
      '<div class="w2-recommend-body">' +
      '<div class="w2-recommend-photo">' + foodArt(recipe) + '</div>' +
      '<div class="w2-recommend-copy"><h4>' + esc(recipe.name) + '</h4>' +
      '<p>' + esc(kcalText(recipe)) + ' · ' + ((recipe.ingredients || []).length) + ' 种原料</p>' +
      '<p class="w2-recommend-ing">' + esc((recipe.ingredients || []).map(function (item) { return item.name; }).join(' · ')) + '</p></div>' +
      '</div>' +
      '<div class="w2-recommend-actions"><button type="button" class="ghost-btn" data-w2-recommend-swap>换一个</button>' +
      '<button type="button" class="primary-btn w2-recommend-cook-btn" data-w2-recommend-cook>开始做菜</button></div>' +
      '</section>';
    return null;
  }

  function swap() {
    const model = store.get();
    const next = HCF.domain.match.pickRecommendation(model, { excludeId: currentId });
    if (!next) {
      HCF.app.toast('今天还没有完全能做的菜');
      return;
    }
    if (next.recipeId === currentId) {
      HCF.app.toast('只有这一道完全能做');
      return;
    }
    currentId = next.recipeId;
    HCF.slots.render('home.recommendation', HCF.app.context());
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    const host = document.querySelector('[data-slot="home.recommendation"]');
    if (!host) return;
    host.addEventListener('click', function (event) {
      if (event.target.closest('[data-w2-recommend-swap]')) {
        swap();
        return;
      }
      if (event.target.closest('[data-w2-rec-stock]')) {
        HCF.router.go('pantry');
        return;
      }
      if (event.target.closest('[data-w2-rec-recipes]')) {
        HCF.router.go('recipes');
        return;
      }
      if (event.target.closest('[data-w2-recommend-cook]')) {
        const recipe = store.util.findRecipe(store.get(), currentId);
        if (!recipe) return;
        HCF.events.emit('cook:start', { recipeId: recipe.id, recipeName: recipe.name });
      }
    });
    mounted = true;
  }

  function render() {}

  HCF.slots.register('home.recommendation', renderSlot, { owner: 'W2', priority: 0 });
  HCF.registerModule('views.recommendCard', {
    owner: 'W2',
    mount: mount,
    render: render,
    swap: swap,
    getCurrentId: function () { return currentId; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
