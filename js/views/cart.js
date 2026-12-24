(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  function entries() {
    const model = store.get();
    return Object.keys(model.prefs.cart).map(function (id) {
      return { recipe: store.util.findRecipe(model, id), qty: model.prefs.cart[id] };
    }).filter(function (entry) { return entry.recipe && entry.qty > 0; });
  }

  function totals() {
    return entries().reduce(function (acc, entry) {
      acc.count += entry.qty;
      if (Number.isSafeInteger(entry.recipe.kcalPer100g)) {
        acc.total += entry.recipe.kcalPer100g * entry.qty;
      } else {
        acc.unfilled += 1;
      }
      return acc;
    }, { count: 0, total: 0, unfilled: 0 });
  }

  function plan() {
    const model = store.get();
    const needs = new Map();
    const missing = [];
    const short = [];
    entries().forEach(function (entry) {
      if (!entry.recipe.ingredients.length) {
        missing.push(entry.recipe.name);
        return;
      }
      entry.recipe.ingredients.forEach(function (item) {
        const key = item.name + '\u0000' + item.unit;
        const amount = decimal.mul(item.amount, entry.qty * decimal.SCALE);
        needs.set(key, decimal.add(needs.get(key) || 0, amount));
      });
    });
    needs.forEach(function (amount, key) {
      const parts = key.split('\u0000');
      const item = store.util.findPantry(model, parts[0], parts[1]);
      if (!item) {
        short.push('关联食材已移除');
        return;
      }
      const available = item.staple ? amount : (item.amount === null ? 0 : item.amount);
      if (amount > available) {
        short.push(item.name + ' 还差 ' + decimal.format(decimal.sub(amount, available)) + item.unit);
      }
    });
    return { needs: needs, missing: missing, short: short };
  }

  function changeQty(recipeId, delta, source) {
    const model = store.get();
    if (!store.util.findRecipe(model, recipeId)) return false;
    const previous = model.prefs.cart[recipeId] || 0;
    const next = Math.max(0, previous + delta);
    if (next === previous) return false;
    if (next === 0) delete model.prefs.cart[recipeId];
    else model.prefs.cart[recipeId] = next;
    store.commit();
    if (next > previous && source && HCF.views.home && HCF.views.home.flyToCart) {
      HCF.views.home.flyToCart(source.getBoundingClientRect());
    }
    return true;
  }

  function render() {
    if (typeof document === 'undefined') return;
    const list = $('cartList');
    const summary = $('cartSummary');
    if (!list || !summary) return;
    const items = entries();
    if (!items.length) {
      list.innerHTML = '<div class="empty-card"><strong>购物车还是空的</strong>回点菜页点一下棕色加号，把想吃的菜放进来。<button class="ghost-btn" data-route="home">去点菜</button></div>';
      summary.innerHTML = '';
      updateCheckout();
      return;
    }
    const home = HCF.views.home;
    list.innerHTML = items.map(function (entry) {
      const prepared = store.get().prefs.checks.cartPrepared.indexOf(entry.recipe.id) >= 0;
      const heat = home ? home.heatInfo(entry.recipe) : { value: '未填', unit: '热量' };
      const heatLabel = heat.value === '未填' ? '热量未填' : heat.value + ' ' + heat.unit;
      return '<div class="list-card ' + (prepared ? 'is-prepared' : '') + '">' +
        '<label class="round-check" title="已备齐"><input type="checkbox" data-prep-check="' + entry.recipe.id + '" ' + (prepared ? 'checked' : '') + '><span></span></label>' +
        '<div class="mini-photo">' + (home ? home.foodArt(entry.recipe.art) : '') + '</div>' +
        '<div class="list-main"><div class="list-title">' + store.util.escapeHtml(entry.recipe.name) + '</div><div class="list-sub">' + store.util.escapeHtml(heatLabel) + ' × ' + entry.qty + '</div><button class="cart-recipe" data-edit-recipe="' + entry.recipe.id + '">' + (entry.recipe.ingredients.length ? '查看 / 修改配方' : '关联食材后结算') + '</button></div>' +
        '<div class="list-side">' + (home ? home.qtyHTML(entry.recipe.id, entry.qty) : '') + '</div>' +
        '</div>';
    }).join('');
    const sums = totals();
    const currentPlan = plan();
    const warning = currentPlan.missing.length
      ? '请先为菜品关联小菜园食材：' + currentPlan.missing.join('、')
      : currentPlan.short.length ? '库存不足：' + currentPlan.short.join('；') : '';
    const details = [];
    currentPlan.needs.forEach(function (amount, key) {
      const parts = key.split('\u0000');
      details.push(store.util.escapeHtml(parts[0]) + ' −' + decimal.format(amount) + store.util.escapeHtml(parts[1]));
    });
    const totalText = sums.count > 0 && sums.unfilled === sums.count ? '热量未填' : '合计 ' + decimal.format(sums.total) + ' 千卡/100克';
    summary.innerHTML = '<div class="cart-summary"><div class="summary-line"><span>共 ' + sums.count + ' 份' + (sums.unfilled ? ' · ' + sums.unfilled + ' 道未填热量' : '') + '</span><strong>' + totalText + '</strong></div>' +
      '<div class="stock-deduction ' + (warning ? 'warn' : '') + '">' + (warning ? store.util.escapeHtml(warning) + (currentPlan.short.length ? '<br><button class="cart-recipe" data-route="pantry">去小菜园补库存 →</button>' : '') : '视觉预览：' + details.join(' · ')) + '</div>' +
      '<button class="primary-btn" id="confirmCheckout" ' + (warning ? 'disabled' : '') + '>确认吃完 · 仅预览</button></div>';
    updateCheckout();
  }

  function updateCheckout() {
    if (typeof document === 'undefined') return;
    const shell = $('appShell');
    const badge = $('checkoutBadge');
    const total = $('checkoutTotal');
    if (!shell || !badge || !total) return;
    const sums = totals();
    shell.classList.toggle('has-cart', sums.count > 0);
    badge.textContent = sums.count;
    total.textContent = sums.count > 0 && sums.unfilled === sums.count ? '热量未填' : decimal.format(sums.total) + ' 千卡/100g';
  }

  function mount() {
    const view = $('view-cart');
    if (!view) return;
    view.addEventListener('click', function (event) {
      const add = event.target.closest('[data-add]');
      if (add) { changeQty(add.dataset.add, 1, add); return; }
      const minus = event.target.closest('[data-minus]');
      if (minus) { changeQty(minus.dataset.minus, -1, null); return; }
      const recipe = event.target.closest('[data-edit-recipe]');
      if (recipe) { HCF.router.go('recipes', { params: { recipeId: recipe.dataset.editRecipe } }); return; }
      if (event.target.closest('#confirmCheckout')) {
        HCF.app.toast('视觉预览：未扣减小菜园库存');
      }
    });
    view.addEventListener('change', function (event) {
      const check = event.target.closest('[data-prep-check]');
      if (!check) return;
      const model = store.get();
      const values = model.prefs.checks.cartPrepared.filter(function (id) { return id !== check.dataset.prepCheck; });
      if (check.checked) values.push(check.dataset.prepCheck);
      model.prefs.checks.cartPrepared = values;
      store.commit();
    });
    const back = $('backCheckout');
    if (back) back.addEventListener('click', function () { HCF.router.back('home'); });
  }

  HCF.registerModule('views.cart', {
    owner: 'W5',
    mount: mount,
    render: render,
    entries: entries,
    totals: totals,
    changeQty: changeQty,
    updateCheckout: updateCheckout
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
