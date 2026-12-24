(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const $ = function (id) { return document.getElementById(id); };

  function render() {
    if (typeof document === 'undefined') return;
    const host = $('favoritesList');
    if (!host) return;
    const model = store.get();
    const byId = new Map(model.recipes.map(function (recipe) { return [recipe.id, recipe]; }));
    const list = model.prefs.favorites.map(function (id) { return byId.get(id); }).filter(Boolean);
    if (!list.length) {
      host.innerHTML = '<div class="empty-card"><strong>收藏本还是空的</strong>在点菜页点星标收藏，喜欢的菜会出现在这里。<button class="ghost-btn" data-route="home">去点菜</button></div>';
      return;
    }
    host.innerHTML = list.map(function (recipe) {
      const checked = model.prefs.checks.favorites.indexOf(recipe.id) >= 0;
      const heat = HCF.views.home.heatInfo(recipe);
      const heatLabel = heat.value === '未填' ? '热量未填' : heat.value + ' ' + heat.unit;
      return '<div class="list-card">' +
        '<label class="round-check" aria-label="勾选 ' + store.util.escapeHtml(recipe.name) + '"><input type="checkbox" data-fav-check="' + recipe.id + '" ' + (checked ? 'checked' : '') + '><span></span></label>' +
        '<div class="mini-photo">' + HCF.views.home.foodArt(recipe.art) + '</div>' +
        '<div class="list-main"><div class="list-title">' + store.util.escapeHtml(recipe.name) + '</div><div class="list-sub">' + store.util.escapeHtml(store.util.recipeSummary(recipe)) + '</div></div>' +
        '<div class="list-side"><span class="list-price">' + store.util.escapeHtml(heatLabel) + '</span><button class="mini-add" data-add="' + recipe.id + '" aria-label="加入购物车">＋</button></div>' +
        '</div>';
    }).join('');
  }

  function mount() {
    const host = $('favoritesList');
    if (!host) return;
    host.addEventListener('click', function (event) {
      const add = event.target.closest('[data-add]');
      if (add) HCF.views.cart.changeQty(add.dataset.add, 1, add);
    });
    host.addEventListener('change', function (event) {
      const check = event.target.closest('[data-fav-check]');
      if (!check) return;
      const model = store.get();
      const values = model.prefs.checks.favorites.filter(function (id) { return id !== check.dataset.favCheck; });
      if (check.checked) values.push(check.dataset.favCheck);
      model.prefs.checks.favorites = values;
      store.commit();
    });
  }

  HCF.registerModule('views.favorites', {
    owner: 'W5',
    mount: mount,
    render: render
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
