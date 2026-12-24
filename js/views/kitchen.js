(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let lastConfirmed = null;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function entries() {
    const model = store.get();
    return Object.keys(model.prefs.cart).map(function (id) {
      return { recipe: store.util.findRecipe(model, id), id: id };
    }).filter(function (entry) { return Boolean(entry.recipe); });
  }

  function ensureDraft(model, id) {
    if (!model.prefs.cookDraft || typeof model.prefs.cookDraft !== 'object') model.prefs.cookDraft = {};
    if (!model.prefs.cookDraft[id]) {
      model.prefs.cookDraft[id] = { checked: false, kcal: null, kcalTouched: false, ingredients: [] };
    }
    return model.prefs.cookDraft[id];
  }

  function parseAmount(text) {
    const value = String(text == null ? '' : text).trim();
    if (!value) return { ok: false };
    try {
      const amount = decimal.parse(value);
      if (amount < 0 || amount > decimal.parse('999999')) return { ok: false };
      return { ok: true, value: amount };
    } catch (_) {
      return { ok: false };
    }
  }

  const intake = HCF.domain.intake;
  const expanded = new Set();

  function freshRow(model, item) {
    const stock = model.pantry.find(p => p.name === item.name);
    return { name:item.name, unit:stock?.unit || item.unit || (item.name === '鸡蛋' ? '个' : '克'), amount:null };
  }

  function ingredientRows(model, recipe, draft) {
    if (draft?.customRows) return draft.ingredients;
    return recipe.ingredients.map(item =>
      draft?.ingredients.find(row => row.name === item.name) || freshRow(model, item)
    );
  }

  function calorieText(kcal) {
    return kcal === null ? '' : decimal.format(kcal) + ' kcal';
  }

  function stepsHTML(recipe) {
    if (!recipe.steps || !recipe.steps.length) {
      return '<p class="cook-empty-line">还没有步骤，点开点菜页的菜品卡片添加做菜流程。</p>';
    }
    return '<ol class="cook-steps">' + recipe.steps.map(function (step) {
      return '<li>' + esc(step) + '</li>';
    }).join('') + '</ol>';
  }

  function rowHTML(item) {
    const name = esc(item.name), unit = esc(item.unit);
    return `<div class="cook-ing-row">
      <span class="cook-ing-name">${name}</span>
      <input type="number" readonly inputmode="none" aria-haspopup="dialog" data-pad="本次用量" class="cook-ing-input" data-cook-ing
        aria-label="${name}数量" data-ing-name="${name}" data-ing-unit="${unit}"
        min="0" max="999999" step="0.001" placeholder="数量" value="${item.amount == null ? '' : decimal.format(item.amount)}">
      <button type="button" class="cook-unit" aria-label="${name}单位" data-unit>${unit} ⌄</button>
      <button type="button" data-remove-row aria-label="本次不使用${name}">×</button>
    </div>`;
  }

  function cardHTML(model, recipe) {
    const draft = model.prefs.cookDraft[recipe.id];
    const rows = ingredientRows(model, recipe, draft);
    const name = esc(recipe.name), id = esc(recipe.id);
    const open = expanded.has(recipe.id);
    return `<article class="cook-card${draft?.checked ? ' is-checked' : ''}${open ? ' expanded' : ''}" data-cook-card="${id}">
      <div class="cook-card-head">
        <label class="round-check cook-check" aria-label="确认吃完 ${name}"><input type="checkbox" data-cook-check="${id}" ${draft?.checked ? 'checked' : ''}><span></span></label>
        <button type="button" class="cook-toggle" aria-expanded="${open}">
          <span class="mini-photo">${HCF.views.thumbnail.art(recipe)}</span>
          <span class="cook-head-copy"><strong>${name}${HCF.views.shared?.byline(recipe.name) || ''}</strong><span class="cook-total"></span></span>
          <span class="cook-arrow" aria-hidden="true">⌄</span>
        </button>
        <button type="button" class="cook-remove" data-cook-remove="${id}" aria-label="移除${name}">移除</button>
      </div>
      <div class="cook-fold" ${open ? '' : 'inert'}><div><div class="cook-body">
        <section class="cook-block">
          <div class="detail-list-head"><h4>原材料</h4><button type="button" class="text-btn" data-extra>＋ 临时添加</button></div>
          <div class="cook-ing-list">${rows.map(rowHTML).join('')}</div>
          <p class="cook-note"></p>
        </section>
        <section class="cook-block"><h4>做菜流程</h4>${stepsHTML(recipe)}</section>
      </div></div></div>
    </article>`;
  }

  function setOpen(card, open) {
    const id = card.dataset.cookCard;
    if (open) expanded.add(id); else expanded.delete(id);
    card.classList.toggle('expanded', open);
    card.querySelector('.cook-fold').inert = !open;
    card.querySelector('.cook-toggle').setAttribute('aria-expanded', String(open));
  }

  function toggleLabel() {
    const cards = document.querySelectorAll('[data-cook-card]');
    $('toggleCook').disabled = !cards.length;
    $('toggleCook').textContent = cards.length && [...cards].every(card => card.classList.contains('expanded')) ? '一键收起' : '一键展开';
  }

  function renderSummary(model) {
    const items = entries();
    if (!items.length) {
      const done = lastConfirmed
        ? '<p class="cook-done-note">' + esc(lastConfirmed.message) + '</p>'
        : '<p>在点菜页点“＋”把想做的菜加进来，再回到这里核对原材料和步骤。</p>';
      return '<div class="empty-card cook-empty">' +
        '<strong>' + (lastConfirmed ? '本次做饭已确认完毕' : '做饭清单还是空的') + '</strong>' +
        done +
        '<div class="cook-empty-actions"><button type="button" class="ghost-btn" data-route="home">去点菜</button><button type="button" class="ghost-btn" data-diary>查看饮食记录</button></div>' +
      '</div>';
    }
    const checkedCount = items.filter(function (entry) {
      const draft = model.prefs.cookDraft && model.prefs.cookDraft[entry.recipe.id];
      return Boolean(draft && draft.checked);
    }).length;
    const allChecked = checkedCount === items.length;
    return '<div class="cook-summary">' +
      '<div class="cook-progress"><span>已吃完 ' + checkedCount + ' / ' + items.length + ' 道</span><strong>' + (allChecked ? '可以确认完毕' : '全部勾选后可确认完毕') + '</strong></div>' +
      '<button type="button" class="primary-btn" id="confirmCookBtn"' + (allChecked ? '' : ' disabled') + '>确认完毕</button>' +
      '<p class="cook-summary-hint">按已填用量扣库存（常备除外），只累计可计算的热量。</p>' +
    '</div>';
  }

  function render() {
    if (typeof document === 'undefined') return;
    if (HCF.router.current() !== 'cook') expanded.clear();
    const list = $('cookList');
    const summary = $('cookSummary');
    if (!list || !summary) return;
    const model = store.get();
    const items = entries();
    if (!items.length) {
      list.innerHTML = '';
    } else {
      list.innerHTML = items.map(function (entry) { return cardHTML(model, entry.recipe); }).join('');
    }
    list.querySelectorAll('[data-cook-card]').forEach(card => readCard(card, false));
    toggleLabel();
    summary.innerHTML = renderSummary(model);
    updateCheckout();
  }

  function addDish(recipeId, source) {
    const model = store.get();
    const recipe = store.util.findRecipe(model, recipeId);
    if (!recipe) return false;
    if (model.prefs.cart[recipeId]) {
      HCF.app.toast('已经在做饭清单里了');
      return false;
    }
    const rect = source && typeof source.getBoundingClientRect === 'function' ? source.getBoundingClientRect() : null;
    lastConfirmed = null;
    model.prefs.cart[recipeId] = 1;
    store.commit();
    if (rect && HCF.views.home && HCF.views.home.flyToCart) HCF.views.home.flyToCart(rect);
    HCF.app.toast('已加入做饭清单');
    return true;
  }

  function removeDish(recipeId) {
    const model = store.get();
    if (!model.prefs.cart[recipeId]) return;
    expanded.delete(recipeId);
    delete model.prefs.cart[recipeId];
    if (model.prefs.cookDraft) delete model.prefs.cookDraft[recipeId];
    lastConfirmed = null;
    store.commit();
    HCF.app.toast('已移出做饭清单');
  }

  function readCard(card, save = true) {
    const model = store.get();
    const recipeId = card.dataset.cookCard;
    const recipe = store.util.findRecipe(model, recipeId);
    const ingredients = [];
    let invalid = null;
    const unknown = [];
    for (const input of card.querySelectorAll('[data-cook-ing]')) {
      const {ingName:name, ingUnit:unit} = input.dataset;
      const parsed = parseAmount(input.value);
      if ((!parsed.ok && input.value) || input.validity.badInput) invalid ||= input;
      if (parsed.value && !intake.gramsPerUnit(model, name, unit)) unknown.push(name);
      ingredients.push({name, unit, amount: parsed.ok ? parsed.value : null});
    }
    const kcal = intake.calculate(model, recipe, ingredients);
    card.querySelector('.cook-total').textContent = calorieText(kcal);
    card.querySelector('.cook-note').textContent = invalid ? '数量最多保留三位小数，范围 0～999999' :
      unknown.length ? '点单位设置每单位克重：' + unknown.join('、') :
      !ingredients.length ? '可临时添加原材料，仅用于这一次做饭。' :
      ingredients.some(row => row.amount === null) ? '用量可留空，全部填写后计算热量。' :
      recipe.kcalPer100g === null ? '在菜品详情填写每百克热量后即可计算。' :
      kcal === null ? '热量超出范围，请核对用量。' : intake.per100Text(recipe);
    const checked = card.querySelector('[data-cook-check]').checked;
    if (save) {
      const draft = ensureDraft(model, recipeId);
      Object.assign(draft, {checked, ingredients, customRows:true});
      if (!store.save()) HCF.app.toast('草稿未保存，请检查存储空间');
    }
    return { recipeId, ingredients, invalid, checked };
  }

  function confirmCook() {
    const cards = [...$('cookList').querySelectorAll('[data-cook-card]')];
    if (!cards.length) return;
    const dishes = [];
    for (const card of cards) {
      const {recipeId, ingredients, invalid, checked} = readCard(card, false);
      if (!checked) return HCF.app.toast('请先勾选吃完每一道菜');
      if (invalid) {
        setOpen(card, true);
        toggleLabel();
        invalid.focus();
        return HCF.app.toast('请检查原材料用量');
      }
      dishes.push({recipeId, ingredients});
    }
    const next = store.util.clone(store.get());
    const result = intake.confirmDishes(next, {fromCart:true, dishes});
    if (!result.ok) return HCF.app.toast(result.error);
    const known = result.logs.filter(log => log.kcal !== null).length;
    const message = [
      known ? '今日已记录 +' + calorieText(result.total) : '',
      known < dishes.length ? (dishes.length - known) + ' 道热量未计入' : '',
      ...result.warnings
    ].filter(Boolean).join('，');
    lastConfirmed = {total:result.total, count:dishes.length, message};
    if (!store.commitMeal(next)) {
      lastConfirmed = null;
      return HCF.app.toast('保存失败，未扣库存，请重试');
    }
    expanded.clear();
    HCF.app.toast('已确认完毕');
  }

  function pickUnit(card, button) {
    const input = button.closest('.cook-ing-row').querySelector('input');
    const {ingName:name, ingUnit:initial} = input.dataset;
    const model = store.get();
    const dialog = HCF.app.sheet(name + ' · 选择单位', `<div class="unit-wheel"></div>
      <form><div class="unit-info"><small></small><label class="unit-conversion"><span></span>
        <input type="number" readonly inputmode="none" aria-haspopup="dialog" data-pad="单位克重" min="0.001" max="999999" step="0.001" placeholder="可选，填克重后换算"></label></div>
        <button class="primary-btn">确定</button></form>`);
    const label = dialog.querySelector('label');
    const grams = label.querySelector('input');
    function update({unit}) {
      label.hidden = intake.isMassUnit(unit);
      const note = dialog.querySelector('.unit-info small');
      note.hidden = !label.hidden;
      note.textContent = label.hidden ? '1 ' + unit + ' = ' + intake.gramsPerUnit(model, name, unit) + ' 克' : '';
      label.querySelector('span').textContent = '每' + unit + '约多少克';
      grams.disabled = label.hidden;
      grams.value = intake.gramsPerUnit(model, name, unit) ?? '';
    }
    update({unit:initial});
    const picker = HCF.views.wheel.mountUnits(dialog, initial, update);
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const {unit} = picker.finish();
      const key = JSON.stringify([name,unit]);
      if (!label.hidden) {
        if (grams.value) model.prefs.unitWeights[key] = Number(grams.value);
        else delete model.prefs.unitWeights[key];
      }
      input.dataset.ingUnit = unit;
      button.textContent = unit + ' ⌄';
      readCard(card);
      $('cookList').querySelectorAll('[data-cook-card]').forEach(other => readCard(other, false));
      dialog.close();
    };
  }

  function addExtra(card) {
    const dialog = HCF.app.sheet('临时添加原材料', `<form><input required maxlength="40" aria-label="原材料名称" data-food
      placeholder="原材料名称" autocomplete="off"><button class="primary-btn">添加到本次</button></form>`);
    const input = dialog.querySelector('input');
    input.excludedFoods = [...card.querySelectorAll('[data-cook-ing]')].map(el => el.dataset.ingName);
    input.oninput = () => input.setCustomValidity('');
    dialog.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name || input.excludedFoods.includes(name)) {
        input.setCustomValidity(!name ? '请填写名称' : '已添加该原材料');
        return input.reportValidity();
      }
      card.querySelector('.cook-ing-list').insertAdjacentHTML('beforeend', rowHTML(freshRow(store.get(), {name})));
      readCard(card);
      dialog.close();
    };
  }

  function showCart() {
    const dialog = HCF.app.sheet('已点菜品', '<div class="cart-pills"></div>');
    drawCart(dialog);
    const header = dialog.querySelector('header');
    header.onpointerdown = e => {
      if (e.target.closest('button')) return;
      header.setPointerCapture(e.pointerId);
      header.onpointerup = end => { if (end.clientY - e.clientY > 45) dialog.close(); };
    };
  }

  function drawCart(dialog) {
    const list = dialog.querySelector('.cart-pills');
    list.replaceChildren();
    for (const {recipe} of entries()) {
      const row = document.createElement('div');
      row.className = 'cart-pill';
      const estimate = intake.estimate(store.get(), recipe);
      row.innerHTML = `<button type="button" class="pill-delete" aria-label="从已点清单删除${esc(recipe.name)}">删除</button>
        <div class="pill-face"><span class="mini-photo">${HCF.views.thumbnail.art(recipe)}</span>
        <strong>${esc(recipe.name)}${HCF.views.shared?.byline(recipe.name) || ''}</strong><small>${estimate === null ? '待估算' : '约 ' + calorieText(estimate)}</small></div>`;
      list.append(row);
      const face = row.querySelector('.pill-face');
      const remove = row.querySelector('button');
      const reveal = open => {
        row.classList.toggle('revealed', open);
        face.style.transform = open ? 'translateX(-48px)' : '';
      };
      remove.onclick = () => {
        removeDish(recipe.id);
        row.remove();
        if (!list.children.length) dialog.close();
      };
      face.onpointerdown = e => {
        const start = e.clientX;
        face.setPointerCapture(e.pointerId);
        face.style.transition = 'none';
        face.onpointermove = move => {
          face.style.transform = 'translateX(' + Math.min(0, Math.max(-54, move.clientX-start)) + 'px)';
        };
        face.onpointerup = end => {
          face.onpointermove = null;
          face.style.transition = '';
          reveal(end.clientX - start < -32);
        };
        face.onpointercancel = () => {
          face.onpointermove = null;
          face.style.transition = '';
          reveal(false);
        };
      };
    }
    if (!list.children.length) dialog.close();
  }

  function updateCheckout() {
    if (typeof document === 'undefined') return;
    const shell = $('appShell');
    const badge = $('checkoutBadge');
    const total = $('checkoutTotal');
    if (!shell || !badge || !total) return;
    const model = store.get();
    const items = entries();
    shell.classList.toggle('has-cart', items.length > 0);
    badge.textContent = String(items.length);
    if (!items.length) {
      total.textContent = '0 道';
      return;
    }
    let sum = 0;
    let missing = false;
    items.forEach(function (entry) {
      const avg = intake.estimate(model, entry.recipe);
      if (avg === null) missing = true;
      else sum = decimal.add(sum, avg);
    });
    const rounded = Math.round(sum / decimal.SCALE) * decimal.SCALE;
    total.textContent = items.length + ' 道 · ' + (missing ? '热量待填' : '约 ' + decimal.format(rounded) + ' kcal');
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    const view = $('view-cook');
    if (!view) return;
    document.querySelector('.checkout-cart').addEventListener('click', showCart);
    view.addEventListener('click', event => {
      const target = event.target;
      const card = target.closest('[data-cook-card]');
      if (target.closest('#toggleCook')) {
        const open = Boolean(view.querySelector('.cook-card:not(.expanded)'));
        view.querySelectorAll('[data-cook-card]').forEach(item => setOpen(item, open));
        toggleLabel();
      } else if (target.closest('#confirmCookBtn')) confirmCook();
      else if (target.closest('[data-cook-remove]')) removeDish(card.dataset.cookCard);
      else if (target.closest('.cook-toggle')) {
        setOpen(card, !card.classList.contains('expanded'));
        toggleLabel();
      } else if (target.closest('[data-unit]')) pickUnit(card, target.closest('[data-unit]'));
      else if (target.closest('[data-extra]')) addExtra(card);
      else if (target.closest('[data-remove-row]')) {
        target.closest('.cook-ing-row').remove();
        readCard(card);
      }
    });
    view.addEventListener('input', event => {
      const card = event.target.closest('[data-cook-card]');
      if (!card) return;
      const {checked} = readCard(card);
      if (event.target.matches('[data-cook-check]')) {
        card.classList.toggle('is-checked', checked);
        $('cookSummary').innerHTML = renderSummary(store.get());
      }
    });
    mounted = true;
  }

  HCF.registerModule('views.kitchen', {
    owner: 'W7',
    mount: mount,
    render: render,
    addDish: addDish,
    removeDish: removeDish,
    entries: entries,
    updateCheckout: updateCheckout,
    drawCart,
    getLastConfirmed: function () { return lastConfirmed; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
