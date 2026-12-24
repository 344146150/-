(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const $ = function (id) { return document.getElementById(id); };
  let mounted = false;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function searchRowHTML(model, recipe) {
    const inCook = Boolean(model.prefs.cart && model.prefs.cart[recipe.id]);
    const heat = HCF.domain.intake.per100Text(recipe);
    const serving = HCF.domain.intake.servingText(model, recipe);
    return '<div class="search-row" data-search-id="' + esc(recipe.id) + '" role="button" tabindex="0">' +
      '<div class="mini-photo">' + HCF.views.thumbnail.art(recipe) + '</div>' +
      '<div class="search-copy"><h4>' + esc(recipe.name) + '</h4>' +
        '<p>' + esc(heat) + '</p>' +
        '<p>每份 ' + esc(serving) + '</p>' +
      '</div>' +
      '<div class="search-side">' +
        '<button type="button" class="add-btn' + (inCook ? ' in-cook' : '') + '" data-add="' + esc(recipe.id) + '" aria-label="' + (inCook ? '已在做饭清单' : '加入做饭清单') + '">' + (inCook ? '✓' : '＋') + '</button>' +
      '</div>' +
    '</div>';
  }

  function render() {
    if (typeof document === 'undefined') return;
    const input = $('searchInput');
    const body = $('searchBody');
    if (!input || !body) return;
    const model = store.get();
    const query = String(input.value || '').trim();
    if (!query) {
      body.innerHTML = '<div class="search-block"><h3>最近搜索</h3><div class="chips">' +
        ['番茄', '鸡蛋', '汤', '鸡', '面'].map(function (tag) {
          return '<button class="chip" type="button" data-chip="' + tag + '">' + tag + '</button>';
        }).join('') +
        '</div></div><div class="search-block"><h3>全部菜品</h3></div>' +
        model.recipes.map(function (recipe) { return searchRowHTML(model, recipe); }).join('');
      return;
    }
    const results = HCF.domain.recipes.searchByName(model, query);
    if (!results.length) {
      body.innerHTML = '<div class="empty-card"><strong>没有找到“' + esc(query) + '”</strong>只按菜名搜索，换个菜名试试，例如“番茄”。</div>';
      return;
    }
    body.innerHTML = '<div class="search-block"><h3>找到 ' + results.length + ' 道菜</h3></div>' +
      results.map(function (recipe) { return searchRowHTML(model, recipe); }).join('');
  }

  function open() {
    const page = $('searchPage');
    if (!page) return;
    page.classList.add('open');
    page.setAttribute('aria-hidden', 'false');
    render();
    setTimeout(function () { if ($('searchInput')) $('searchInput').focus(); }, 180);
  }

  function close() {
    const page = $('searchPage');
    if (!page) return;
    page.classList.remove('open');
    page.setAttribute('aria-hidden', 'true');
    if ($('searchInput')) $('searchInput').blur();
  }

  function openRecipe(id) {
    if (HCF.router.current() === 'search') HCF.router.back('home');
    else if (HCF.router.current() !== 'home') HCF.router.replace('home');
    if (HCF.views.home) HCF.views.home.jumpToRecipe(id);
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    const page = $('searchPage');
    if (!page) return;
    page.addEventListener('click', function (event) {
      const chip = event.target.closest('[data-chip]');
      if (chip) {
        $('searchInput').value = chip.dataset.chip;
        render();
        $('searchInput').focus();
        return;
      }
      const add = event.target.closest('[data-add]');
      if (add) {
        HCF.views.kitchen.addDish(add.dataset.add, add);
        return;
      }
      const row = event.target.closest('[data-search-id]');
      if (row) openRecipe(row.dataset.searchId);
    });
    page.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.target.closest('button, input')) return;
      const row = event.target.closest('[data-search-id]');
      if (!row) return;
      event.preventDefault();
      openRecipe(row.dataset.searchId);
    });
    if ($('closeSearchBtn')) $('closeSearchBtn').addEventListener('click', function () { HCF.router.back('home'); });
    if ($('clearSearchBtn')) $('clearSearchBtn').addEventListener('click', function () {
      $('searchInput').value = '';
      render();
      $('searchInput').focus();
    });
    if ($('searchInput')) $('searchInput').addEventListener('input', render);
    mounted = true;
  }

  HCF.registerModule('views.search', {
    owner: 'W5',
    mount: mount,
    render: render,
    open: open,
    close: close
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
