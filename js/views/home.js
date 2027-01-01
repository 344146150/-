(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  const CATEGORIES = [
    ['all', '全部'], ['hot', '荤菜', 'meat'], ['mixed', '荤素搭配'], ['light', '素菜'], ['soup', '汤品'],
    ['staple', '主食'], ['sweet', '零食'], ['fruit', '水果'], ['takeout', '外卖'], ['canteen', '食堂']
  ].map(([id, name, icon = id]) => ({ id, name, icon }));

  function categoryArt(icon) {
    const ext = ['meat', 'mixed', 'fruit', 'takeout', 'canteen'].includes(icon) ? '.svg' : '.png';
    return '<img src="assets/category-' + icon + ext + '" alt="" draggable="false">';
  }

  const FOOD_ASSETS = {
    tomato: 'assets/dish-tomato.png',
    stirfry: 'assets/dish-stirfry.png',
    soup: 'assets/dish-soup.png',
    rice: 'assets/dish-rice.png',
    noodles: 'assets/dish-noodles.png',
    salad: 'assets/dish-salad.png',
    dessert: 'assets/dish-dessert.png'
  };
  const FOOD_TILE_COLORS = {
    tomato: '#FBE9E4',
    stirfry: '#FBF0D8',
    soup: '#EAF2F1',
    rice: '#FBF1CF',
    noodles: '#F8EAD7',
    salad: '#E8F1E2',
    dessert: '#F9E6EA'
  };

  let activeCat = 'all';

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function foodArt(kind) {
    if (['mixed','fruit','takeout','canteen'].includes(kind)) return categoryArt(kind);
    const key = Object.prototype.hasOwnProperty.call(FOOD_ASSETS, kind) ? kind : 'stirfry';
    return '<img data-asset="dish-' + key + '" src="' + FOOD_ASSETS[key] + '" alt="" aria-hidden="true" draggable="false" style="background-color:' + FOOD_TILE_COLORS[key] + '">';
  }

  function orderedRecipes() {
    const model = store.get();
    const byId = new Map(model.recipes.map(function (recipe) { return [recipe.id, recipe]; }));
    const result = [];
    model.prefs.recipeOrder.forEach(function (id) {
      if (byId.has(id)) {
        result.push(byId.get(id));
        byId.delete(id);
      }
    });
    byId.forEach(function (recipe) { result.push(recipe); });
    return result;
  }

  function ratingText(rating) {
    return rating === null || rating === undefined || rating === '' ? '未评分' : Number(rating).toFixed(1);
  }

  function starClass(value, index) {
    const fill = Math.max(0, Math.min(1, Number(value || 0) - index));
    if (fill >= 1) return 'full';
    if (fill >= 0.5) return 'half';
    return 'empty';
  }

  function starItems(rating) {
    const value = rating === null || rating === undefined ? 0 : Number(rating) || 0;
    let html = '';
    for (let index = 0; index < 5; index += 1) {
      html += '<span class="star ' + starClass(value, index) + '" aria-hidden="true">★</span>';
    }
    return html;
  }

  function starsHTML(rating) {
    const html = starItems(rating);
    return '<span class="stars" role="img" aria-label="评分 ' + esc(ratingText(rating)) + '">' + html + '</span>';
  }

  function per100Text(recipe) {
    return HCF.domain.intake.per100Text(recipe);
  }

  function servingText(model, recipe) {
    return HCF.domain.intake.servingText(model, recipe);
  }

  function heatInfo(recipe) {
    const value = recipe && recipe.kcalPer100g !== null && recipe.kcalPer100g !== undefined
      ? decimal.format(recipe.kcalPer100g)
      : '未填';
    return { value: value, unit: 'kcal/100g', text: per100Text(recipe) };
  }

  function heatHTML(recipe) {
    return '<span class="heat-inline">' + esc(per100Text(recipe)) + '</span>';
  }

  function addButtonHTML(recipeId, inCook) {
    if (inCook) {
      return '<button type="button" class="add-btn in-cook" data-add="' + esc(recipeId) + '" aria-label="已选，移出做饭清单">✓</button>';
    }
    return '<button type="button" class="add-btn" data-add="' + esc(recipeId) + '" aria-label="加入做饭清单">＋</button>';
  }

  function prepUnit(name, fallback) {
    const stock = store.get().pantry.find(function (item) { return item.name === name; });
    if (stock && stock.unit) return stock.unit;
    if (name === '鸡蛋') return '个';
    return fallback || '克';
  }

  function prepRowHTML(item) {
    const value = item || {};
    const unit = value.unit || prepUnit(value.name || '', '克');
    const amount = value.amount ? decimal.format(value.amount) : '';
    const label = value.name || '原料';
    return '<div class="prep-row" data-prep-row>' +
      '<input class="prep-name" data-prep-name data-food placeholder="原料" aria-label="原料名称" autocomplete="off" value="' + esc(value.name || '') + '">' +
      '<input class="prep-amount" data-prep-amount type="number" readonly inputmode="none" aria-haspopup="dialog" data-pad="原料用量" data-pad-title="' + esc(label) + ' · 用量" data-ing-unit="' + esc(unit) + '" min="0" max="999999" step="0.001" placeholder="用量" aria-label="' + esc(label) + '用量" value="' + esc(amount) + '">' +
      '<span class="prep-unit" data-prep-unit>' + esc(unit) + '</span>' +
      '<button type="button" class="prep-remove" data-remove-prep aria-label="移除原料">×</button>' +
    '</div>';
  }

  function syncPrepUnit(row) {
    if (!row) return;
    const nameInput = row.querySelector('[data-prep-name]');
    const unitLabel = row.querySelector('[data-prep-unit]');
    const amountInput = row.querySelector('[data-prep-amount]');
    if (!nameInput || !unitLabel || !amountInput) return;
    const name = nameInput.value.trim();
    const unit = prepUnit(name, unitLabel.textContent.trim() || '克');
    unitLabel.textContent = unit;
    amountInput.dataset.ingUnit = unit;
    amountInput.dataset.padTitle = (name || '原料') + ' · 用量';
    amountInput.setAttribute('aria-label', (name || '原料') + '用量');
  }

  function stepRowHTML(text, index) {
    return '<div class="step-row" data-step-row>' +
      '<span class="step-num" data-step-num>' + (index + 1) + '</span>' +
      '<textarea class="step-input" data-step-input rows="2" maxlength="300" placeholder="第 ' + (index + 1) + ' 步怎么做">' + esc(text || '') + '</textarea>' +
      '<button type="button" class="step-remove" data-remove-step aria-label="移除步骤">×</button>' +
    '</div>';
  }

  function ratingSummary(recipe) {
    return starsHTML(recipe.rating) + '<span class="rating-value rating-text">' + esc(ratingText(recipe.rating)) + '</span>';
  }

  function ratingEditorHTML(recipe) {
    const value = recipe.rating ?? '';
    return '<div class="rating-editor" data-rating-editor="' + esc(recipe.id) + '">' +
      '<div class="rating-stars stars" role="slider" tabindex="0" aria-label="滑动评分" aria-valuemin="0" aria-valuemax="5" aria-valuenow="' + (value || 0) + '">' +
        starItems(value) +
      '</div><span class="rating-value rating-text" data-rating-value>' + esc(ratingText(value)) + '</span>' +
      '<button type="button" class="text-btn rating-clear" data-rating-clear>清除</button></div>';
  }

  function dishPanelHTML(recipe) {
    const model = store.get();
    const prepRows = (recipe.ingredients || []).map(prepRowHTML).join('');
    const stepRows = (recipe.steps || []).map(stepRowHTML).join('');
    const prepEmpty = (recipe.ingredients || []).length ? ' hidden' : '';
    const stepEmpty = (recipe.steps || []).length ? ' hidden' : '';
    const ratingAttr = recipe.rating === null || recipe.rating === undefined ? '' : String(recipe.rating);
    return '<div class="dish-detail-panel">' +
      '<form class="dish-detail-form" data-detail-form="' + esc(recipe.id) + '" data-rating-value="' + esc(ratingAttr) + '" novalidate>' +
        '<header class="dish-detail-head"><button type="button" class="dish-collapse-btn" data-dish-toggle="' + esc(recipe.id) + '" aria-label="关闭编辑">×</button><strong>编辑菜品</strong>' +
          addButtonHTML(recipe.id, Boolean(model.prefs.cart[recipe.id])) + '</header>' +
        '<div class="detail-cover"><div class="thumb-field"></div><div><h2>' + esc(recipe.name) + '</h2>' +
        '<button type="button" class="category-field" data-category aria-label="分类" aria-haspopup="dialog" value="' + esc(recipe.category) + '">' + HCF.views.fields.label(recipe.category) + '</button></div></div>' +
        '<div class="detail-field-block">' +
          '<span class="detail-label">评分（0～5 星，半分可选）</span>' +
          ratingEditorHTML(recipe) +
        '</div>' +
        '<div class="detail-field-grid">' +
          '<label class="detail-field">每100克热量（kcal）<input data-detail-kcal type="number" readonly inputmode="none" aria-haspopup="dialog" data-pad="每100克热量" min="0" max="999999" step="0.001" placeholder="未填 kcal" value="' + esc(recipe.kcalPer100g === null || recipe.kcalPer100g === undefined ? '' : decimal.format(recipe.kcalPer100g)) + '"></label>' +
          '<label class="detail-field">默认每份重量（克）<input data-portion type="number" min="0.001" max="999999" step="0.001" readonly inputmode="none" aria-haspopup="dialog" data-pad="默认每份重量" value="' + (recipe.portion ? decimal.format(recipe.portion) : '100') + '"></label>' +
        '</div>' +
        '<div class="detail-list-block">' +
          '<div class="detail-list-head"><strong>原材料</strong><button type="button" class="ghost-btn detail-add-btn" data-add-prep>＋ 添加</button></div>' +
          '<div class="prep-rows" data-prep-rows>' + prepRows + '</div>' +
          '<p class="detail-empty" data-prep-empty' + prepEmpty + '>还没有原材料，点“＋ 添加”补充原料名称。</p>' +
          '<p class="detail-hint">每道原材料都可以填写用量；第一次填写的用量会同步从小菜园扣除，之后只改用量不会再扣库存。</p>' +
        '</div>' +
        '<div class="detail-list-block">' +
          '<div class="detail-list-head"><strong>做菜流程</strong><button type="button" class="ghost-btn detail-add-btn" data-add-step>＋ 添加步骤</button></div>' +
          '<div class="step-rows" data-step-rows>' + stepRows + '</div>' +
          '<p class="detail-empty" data-step-empty' + stepEmpty + '>还没有步骤，点“＋ 添加步骤”写下做菜流程。</p>' +
        '</div>' +
        '<button class="primary-btn detail-save-btn" type="submit">保存菜品设置</button>' +
        '<div class="detail-danger-zone">' +
          '<button type="button" class="text-btn danger-link" data-detail-delete>删除这道菜</button>' +
          '<div class="detail-delete-confirm" data-delete-confirm hidden>' +
            '<p>删除菜谱？已有热量记录、做饭批次和购物清单中的菜名快照会保留。</p>' +
            '<div><button type="button" class="ghost-btn" data-delete-cancel>取消</button><button type="button" class="primary-btn detail-delete-ok" data-delete-confirm-btn>确认删除</button></div>' +
          '</div>' +
        '</div>' +
      '</form>' +
    '</div>';
  }

  function dishCardHTML(recipe) {
    const model = store.get();
    const inCook = Boolean(model.prefs.cart[recipe.id]);
    const summary = store.util.recipeSummary(recipe);
    return '<article class="dish-card" data-id="' + esc(recipe.id) + '" data-cat="' + esc(recipe.category) + '">' +
      '<div class="dish-photo">' + HCF.views.thumbnail.art(recipe) + '</div>' +
      '<div class="dish-info">' +
        '<div class="dish-top">' +
          '<h3>' + esc(recipe.name) + '</h3>' +
          '<button type="button" class="dish-expand-btn" data-dish-toggle="' + esc(recipe.id) + '" aria-haspopup="dialog" aria-label="查看菜品详情">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="dish-rating">' + ratingSummary(recipe) + '</div>' +
        '<div class="dish-ing-row"><div class="dish-ing">' + esc(summary || '还没有原材料') + '</div></div>' +
        '<div class="dish-heats">' +
          '<span class="dish-heat-line"><small>每100克</small><strong>' + esc(per100Text(recipe)) + '</strong></span>' +
          '<span class="dish-heat-line"><small>每份</small><strong>' + esc(servingText(model, recipe)) + '</strong></span>' +
        '</div>' +
        '<div class="dish-bottom">' +
          '<button type="button" class="dish-edit-link" data-dish-toggle="' + esc(recipe.id) + '">' + (recipe.steps && recipe.steps.length ? '编辑 / 做菜流程' : '编辑热量 · 评分 · 流程') + '</button>' +
          '<div class="qty-control">' + addButtonHTML(recipe.id, inCook) + '</div>' +
        '</div>' +
      '</div>' +
    '</article>';
  }

  function renderCategories() {
    const host = $('categories');
    if (!host || host.childElementCount) return;
    host.innerHTML = CATEGORIES.map(function (category) {
      return '<button class="cat-btn ' + (activeCat === category.id ? 'active' : '') + '" data-cat="' + category.id + '" aria-pressed="' + (activeCat === category.id) + '">' + categoryArt(category.icon) + '<span>' + category.name + '</span></button>';
    }).join('');
  }

  function renderDishes() {
    const host = $('dishList');
    if (!host) return;
    const list = orderedRecipes().filter(r => activeCat === 'all' || r.category === activeCat);

    if (!list.length && activeCat !== 'all') {
      host.innerHTML = '<div class="empty-card"><strong>这个分类还没有菜品</strong><button class="ghost-btn" data-show-all>查看全部</button></div>';
      return;
    }
    if (!list.length) {
      host.innerHTML = '<div class="empty-card"><strong>菜单还是空的</strong>点底部中间的＋写一道新菜。<button class="ghost-btn" id="homeWriteEmpty">写新菜</button></div>';
      return;
    }
    host.innerHTML = CATEGORIES.filter(function (category) { return category.id !== 'all'; }).map(function (category) {
      const items = list.filter(function (recipe) { return recipe.category === category.id; });
      if (!items.length) return '';
      return '<section class="dish-section" id="sec-' + category.id + '" data-cat="' + category.id + '">' +
        '<div class="section-head"><h2>' + category.name + '</h2><span>' + items.length + ' 道</span></div>' +
        items.map(dishCardHTML).join('') +
        '</section>';
    }).join('');
  }

  function setActiveCategory(categoryId) {
    activeCat = categoryId;
    const host = $('categories');
    if (!host) return;
    host.querySelectorAll('.cat-btn').forEach(function (button) {
      const active = button.dataset.cat === categoryId;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      if (active && host.clientWidth) {
        const x = button.getBoundingClientRect().left - host.getBoundingClientRect().left;
        if (x < 0 || x + button.offsetWidth > host.clientWidth)
          host.scrollTo({left:host.scrollLeft + x - 16, behavior:reduced()?'instant':'smooth'});
      }
    });
  }

  function filterCategory(id) {
    setActiveCategory(id);
    renderDishes();
    $('dishScroll').scrollTop = 0;
  }

  function cardFor(id) {
    return document.querySelector('#dishList .dish-card[data-id="' + CSS.escape(id) + '"]');
  }

  function previewHTML(recipe) {
    const model = store.get(), id = esc(recipe.id);
    const ingredients = HCF.views.kitchen.ingredientRows(model,recipe,model.prefs.cookDraft[recipe.id]);
    const rows = ingredients.map(item => `<li><img src="assets/pantry/${HCF.views.pantry.iconFor(item)}.png" alt="">
      <strong>${esc(item.name)}</strong><span>${item.amount == null ? '用量待填' : decimal.format(item.amount)+' '+esc(item.unit)}</span></li>`);
    return `<header class="dish-detail-head"><h2>${esc(recipe.name)}</h2>
      <button class="text-btn" data-edit-dish>编辑</button>
      <button class="dish-collapse-btn" data-dish-toggle="${id}" aria-label="关闭详情">×</button></header>
      <div class="dish-preview"><div class="dish-photo">${HCF.views.thumbnail.art(recipe)}</div>
        <div>★ ${esc(ratingText(recipe.rating))}<strong>${esc(servingText(model,recipe))}</strong></div></div>
      <div class="prep-tabs"><button aria-pressed="true">食材用量</button><button aria-pressed="false">烹饪步骤</button></div>
      <div class="preview-body"><ul>${rows.join('') || '<li>还没有食材，点编辑添加</li>'}</ul>
      <div hidden>${HCF.views.kitchen.stepsHTML(recipe)}</div></div>
      <button class="primary-btn" data-add="${id}">${model.prefs.cart[recipe.id] ? '✓ 已选，点击移出清单' : '＋ 加入做饭清单'}</button>`;
  }

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function cardTransform(page,card) {
    const r = card.getBoundingClientRect(), b = page.getBoundingClientRect();
    return `translate(${r.x-b.x+(r.width-b.width)/2}px,${r.y-b.y+(r.height-b.height)/2}px) scale(${r.width/b.width},${r.height/b.height})`;
  }

  function closeOpenDish() {
    const page = $('dishPage');
    if (!page) return false;
    if (page.dataset.closing) return true;
    page.dataset.closing = 'true';
    page.inert = true;
    const card = cardFor(page.dataset.id);
    const finish = () => {
      page.shade.remove();
      page.remove();
      document.querySelectorAll('[data-dish-inert]').forEach(el => { el.inert = false; delete el.dataset.dishInert; });
      card?.querySelector('button')?.focus({ preventScroll: true });
    };
    if (reduced() || !card?.offsetWidth) finish();
    else {
      const timing = {duration:260,easing:'cubic-bezier(.44,0,.3,1)',fill:'forwards'};
      const start = getComputedStyle(page);
      const first = {transform:start.transform,opacity:start.opacity};
      page.getAnimations().forEach(a=>a.cancel());
      page.shade.animate([{}, {opacity:0}], timing);
      page.animate([first,{transform:cardTransform(page,card),opacity:.2,borderRadius:'38px'}],timing).finished.then(finish,finish);
    }
    return true;
  }

  function toggleDish(id) {
    if ($('dishPage')) return closeOpenDish();
    const recipe = store.util.findRecipe(store.get(), id);
    const card = cardFor(id);
    if (!recipe || !card) return;
    const page = document.createElement('section');
    page.id = 'dishPage';
    page.dataset.id = id;
    page.className = 'preview';
    page.setAttribute('role', 'dialog');
    page.setAttribute('aria-modal', 'true');
    page.setAttribute('aria-label', recipe.name);
    page.addEventListener('input', () => { page.dataset.dirty = '1'; });
    page.addEventListener('click', e => {
      if (e.target.closest('[data-edit-dish]')) {
        page.getAnimations().forEach(a=>a.cancel());
        page.classList.remove('preview');
        refreshOpenDish(store.util.findRecipe(store.get(),id));
        page.scrollTop = 0;
        page.querySelector('button').focus({preventScroll:true});
        if (!reduced()) page.animate([{transform:'translateY(22px)',opacity:.5},{}],{duration:230,easing:'ease-out'});
      }
      if (e.target.closest('.prep-tabs button')) {
        page.querySelectorAll('.prep-tabs button').forEach((btn,i)=>{
          btn.setAttribute('aria-pressed',String(btn===e.target));
          page.querySelector('.preview-body').children[i].hidden = btn!==e.target;
        });
      }
      if (e.target.closest('[data-add-prep],[data-remove-prep],[data-add-step],[data-remove-step],[data-clear-thumb],[data-category],[data-pad]')) page.dataset.dirty = '1';
    });
    page.innerHTML = previewHTML(recipe);
    document.querySelectorAll('#view-home > *, .bottom-nav').forEach(el => {
      if (!el.inert) { el.inert = true; el.dataset.dishInert = '1'; }
    });
    const shade = page.shade = document.createElement('div');
    shade.className = 'dish-frost';
    shade.onclick = closeOpenDish;
    $('view-home').append(shade,page);
    if (!reduced()) {
      shade.animate([{opacity:0},{opacity:1}],{duration:260});
      page.animate([{transform:cardTransform(page,card),borderRadius:'38px',opacity:.25},
        {opacity:1,offset:.32},{transform:'none',opacity:1}],
        {duration:500,easing:'cubic-bezier(.19,.8,.28,1)'});
    }
    page.querySelector('.dish-collapse-btn').focus({preventScroll:true});
  }

  function refreshOpenDish(recipe) {
    const page = $('dishPage');
    if (!page || page.dataset.closing) return;
    if (!recipe) { closeOpenDish(); return; }
    if (page.classList.contains('preview')) { page.innerHTML = previewHTML(recipe); return; }
    if (page.dataset.dirty) {
      page.querySelector('.detail-save-btn').textContent = '对方已修改，确认覆盖保存';
      return;
    }
    page.innerHTML = dishPanelHTML(recipe);
    HCF.views.thumbnail.picker(page.querySelector('.thumb-field'),recipe);
  }

  function jumpToRecipe(id, edit = false) {
    const recipe = store.util.findRecipe(store.get(), id);
    if (!recipe) return;
    if (HCF.router.current() !== 'home') HCF.router.replace('home');
    filterCategory('all');
    requestAnimationFrame(() => {
      const card = cardFor(id);
      if (!card) return;
      card.scrollIntoView({block:'center',behavior:'instant'});
      toggleDish(id);
      if (edit) $('dishPage')?.querySelector('[data-edit-dish]')?.click();
    });
  }

  function pulseCart(id) {
    if (reduced()) return;
    cardFor(id)?.querySelector('[data-add]')?.animate([{scale:'.78'},{scale:'1.12'},{scale:'1'}],{duration:285,easing:'ease-out'});
    $('checkoutBadge').animate([{scale:'.85'},{scale:'1.3'},{scale:'1'}],{duration:380});
  }

  function paintRatingEditor(editor, value) {
    const slider = editor.querySelector('.rating-stars');
    slider.setAttribute('aria-valuenow', value || 0);
    slider.querySelectorAll('.star').forEach((star, i) => {
      star.className = 'star ' + starClass(value, i);
    });
    editor.querySelector('[data-rating-value]').textContent = ratingText(value);
  }

  function saveRating(editor, rating) {
    const id = editor.dataset.ratingEditor;
    const recipe = store.util.findRecipe(store.get(), id);
    if (!recipe) return;
    const old = recipe.rating;
    recipe.rating = rating;
    if (!store.save()) {
      recipe.rating = old;
      HCF.app.toast('评分未保存，请检查存储空间');
    }
    const form = editor.closest('form');
    if (form) form.dataset.ratingValue = recipe.rating ?? '';
    paintRatingEditor(editor, recipe.rating);
    const summary = cardFor(id)?.querySelector('.dish-rating');
    if (summary) summary.innerHTML = ratingSummary(recipe);
  }

  function mountRatings(view) {
    view.addEventListener('pointerdown', event => {
      const slider = event.target.closest('.rating-stars');
      if (!slider || !event.isPrimary || event.button !== 0) return;
      const editor = slider.closest('[data-rating-editor]');
      const rect = slider.getBoundingClientRect();
      const original = store.util.findRecipe(store.get(), editor.dataset.ratingEditor).rating;
      let value = original;
      slider.setPointerCapture(event.pointerId);
      const move = e => {
        if (e.pointerId !== event.pointerId) return;
        const next = Math.min(5, Math.max(0, Math.ceil((e.clientX - rect.left) * 10 / rect.width) / 2));
        if (value === next) return;
        value = next;
        paintRatingEditor(editor, next);
        if (root.AndroidFileBridge?.ratingTick) root.AndroidFileBridge.ratingTick();
        else navigator.vibrate?.(6);
      };
      move(event);
      slider.onpointermove = move;
      slider.onlostpointercapture = slider.onpointerup = e => {
        if (e.pointerId !== event.pointerId) return;
        slider.onpointermove = slider.onlostpointercapture = slider.onpointerup = null;
        if (e.type === 'pointerup') { move(e); saveRating(editor, value); }
        else paintRatingEditor(editor, original);
      };
    });
    view.addEventListener('keydown', event => {
      const el = event.target.closest('.rating-stars');
      if (!el) return;
      const delta = { ArrowRight: .5, ArrowUp: .5, ArrowLeft: -.5, ArrowDown: -.5 }[event.key];
      if (!delta) return;
      event.preventDefault();
      saveRating(el.closest('[data-rating-editor]'), Math.max(0, Math.min(5, Number(el.getAttribute('aria-valuenow')) + delta)));
    });
  }

  function renumberSteps(panel) {
    panel.querySelectorAll('[data-step-row]').forEach(function (row, index) {
      const num = row.querySelector('[data-step-num]');
      if (num) num.textContent = String(index + 1);
      const input = row.querySelector('[data-step-input]');
      if (input) input.placeholder = '第 ' + (index + 1) + ' 步怎么做';
    });
  }

  function addPrepRow(panel) {
    const rows = panel.querySelector('[data-prep-rows]');
    if (!rows) return;
    const empty = panel.querySelector('[data-prep-empty]');
    if (empty) empty.hidden = true;
    rows.insertAdjacentHTML('beforeend', prepRowHTML({}));
    const input = rows.lastElementChild && rows.lastElementChild.querySelector('[data-prep-name]');
    if (input) input.focus();
  }

  function addStepRow(panel) {
    const rows = panel.querySelector('[data-step-rows]');
    if (!rows) return;
    const empty = panel.querySelector('[data-step-empty]');
    if (empty) empty.hidden = true;
    const index = rows.querySelectorAll('[data-step-row]').length;
    rows.insertAdjacentHTML('beforeend', stepRowHTML('', index));
    const input = rows.lastElementChild && rows.lastElementChild.querySelector('[data-step-input]');
    if (input) input.focus();
  }

  function handlePanelAction(event) {
    const editor = event.target.closest('[data-rating-editor]');
    if (editor) {
      if (event.target.closest('[data-rating-clear]')) saveRating(editor, null);
      return true;
    }
    const addPrep = event.target.closest('[data-add-prep]');
    if (addPrep) { addPrepRow(addPrep.closest('[data-detail-form]')); return true; }
    const removePrep = event.target.closest('[data-remove-prep]');
    if (removePrep) {
      const panel = removePrep.closest('[data-detail-form]');
      removePrep.closest('[data-prep-row]').remove();
      const empty = panel && panel.querySelector('[data-prep-empty]');
      if (empty && !panel.querySelector('[data-prep-row]')) empty.hidden = false;
      return true;
    }
    const addStep = event.target.closest('[data-add-step]');
    if (addStep) { addStepRow(addStep.closest('[data-detail-form]')); return true; }
    const removeStep = event.target.closest('[data-remove-step]');
    if (removeStep) {
      const panel = removeStep.closest('[data-detail-form]');
      removeStep.closest('[data-step-row]').remove();
      if (panel) {
        renumberSteps(panel);
        const empty = panel.querySelector('[data-step-empty]');
        if (empty && !panel.querySelector('[data-step-row]')) empty.hidden = false;
      }
      return true;
    }
    const deleteButton = event.target.closest('[data-detail-delete]');
    if (deleteButton) {
      const confirm = deleteButton.closest('[data-detail-form]').querySelector('[data-delete-confirm]');
      if (confirm) confirm.hidden = false;
      return true;
    }
    if (event.target.closest('[data-delete-cancel]')) {
      const confirm = event.target.closest('[data-delete-confirm]');
      if (confirm) confirm.hidden = true;
      return true;
    }
    const confirmDelete = event.target.closest('[data-delete-confirm-btn]');
    if (confirmDelete) {
      const form = confirmDelete.closest('[data-detail-form]');
      if (!form) return true;
      const id = form.dataset.detailForm;
      const next = store.util.clone(store.get());
      const old = store.util.findRecipe(next,id)?.coverPhotoId;
      const result = HCF.domain.recipes.remove(next, id);
      if (!result.ok) { HCF.app.toast(result.error); return true; }
      if (!store.commitMeal(next)) { HCF.app.toast('删除失败，请重试'); return true; }
      HCF.views.thumbnail.discard(old);
      closeOpenDish();
      HCF.app.toast('菜品已删除，历史与清单快照已保留');
      return true;
    }
    return false;
  }

  async function saveDetailForm(form) {
    const id = form.dataset.detailForm;
    const ratingRaw = form.dataset.ratingValue;
    const ingredients = Array.from(form.querySelectorAll('[data-prep-row]')).map(function (row) {
      const unitLabel = row.querySelector('[data-prep-unit]');
      const amountInput = row.querySelector('[data-prep-amount]');
      return {
        name: row.querySelector('[data-prep-name]').value,
        unit: unitLabel ? unitLabel.textContent.trim() : '克',
        amountText: amountInput ? amountInput.value : ''
      };
    });
    const steps = Array.from(form.querySelectorAll('[data-step-row] [data-step-input]')).map(function (input) {
      return input.value;
    });
    const result = await HCF.views.thumbnail.save(form,model => HCF.domain.recipes.updateDetails(model, id, {
      portionText: form.querySelector('[data-portion]').value,
      category: form.querySelector('[data-category]').value,
      kcalText: form.querySelector('[data-detail-kcal]').value,
      rating: ratingRaw === '' ? null : Number(ratingRaw),
      ingredients: ingredients,
      steps: steps
    }));
    if (!result) return;
    if (!result.ok) {
      HCF.app.toast(result.error);
      return;
    }
    const category = form.querySelector('[data-category]').value;
    if (activeCat !== 'all' && activeCat !== category) filterCategory(category);
    closeOpenDish();
    HCF.app.toast('菜品设置已保存');
  }

  function updateDate() {
    const label = $('todayLabel');
    if (!label) return;
    const text = store.util.localTodayLabel(new Date()) + '　周' + '日一二三四五六'[new Date().getDay()];
    if (label.textContent === text) return;
    label.textContent = text;
    if ($('view-me').classList.contains('active')) {
      HCF.views.me.render();
      HCF.slots.render('me.intake', HCF.app.context());
    }
  }

  function render() {
    if (typeof document === 'undefined') return;
    updateDate();
    renderCategories();
    renderDishes();
    if (HCF.views.kitchen) HCF.views.kitchen.updateCheckout();
  }

  function mount() {
    const view = $('view-home');
    if (!view) return;
    view.addEventListener('click', function (event) {
      if (event.target.closest('#homeWriteEmpty')) { HCF.router.go('recipes'); return; }
      const toggle = event.target.closest('[data-dish-toggle]');
      if (toggle) { toggleDish(toggle.dataset.dishToggle); return; }
      const category = event.target.closest('.cat-btn');
      if (category) { filterCategory(category.dataset.cat); return; }
      if (event.target.closest('[data-show-all]')) { filterCategory('all'); return; }
      if (handlePanelAction(event)) return;
      const add = event.target.closest('[data-add]');
      if (add) {
        if ($('dishPage')?.dataset.closing) return;
        const id = add.dataset.add;
        if (store.get().prefs.cart[id]) HCF.views.kitchen.removeDish(id);
        else HCF.views.kitchen.addDish(id);
        pulseCart(id);
        if (add.closest('#dishPage.preview')) closeOpenDish();
        else if (add.closest('#dishPage')) add.outerHTML = addButtonHTML(id,Boolean(store.get().prefs.cart[id]));
        return;
      }
      if (event.target.closest('button, input, select, textarea, label, a, form')) return;
      const card = event.target.closest('#dishList .dish-card');
      if (card) toggleDish(card.dataset.id);
    });
    view.addEventListener('submit', function (event) {
      const form = event.target.closest('[data-detail-form]');
      if (!form) return;
      event.preventDefault();
      saveDetailForm(form);
    });
    view.addEventListener('input', function (event) {
      const nameInput = event.target.closest('[data-prep-name]');
      if (nameInput) syncPrepUnit(nameInput.closest('[data-prep-row]'));
    });
    view.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.target.closest('button, input, select, textarea, .rating-stars')) return;
      const card = event.target.closest('#dishList .dish-card');
      if (!card) return;
      event.preventDefault();
      toggleDish(card.dataset.id);
    });
    const search = $('openSearchBtn');
    if (search) search.addEventListener('click', function () { HCF.router.go('search'); });
    mountRatings(view);
    setInterval(updateDate, 30000);
    document.addEventListener('visibilitychange', updateDate);
  }

  HCF.registerModule('views.home', {
    owner: 'W1',
    mount: mount,
    render: render,
    foodArt: foodArt,
    heatInfo: heatInfo,
    heatHTML: heatHTML,
    starsHTML: starsHTML,
    jumpToRecipe: jumpToRecipe,
    closeOpenDish: closeOpenDish, refreshOpenDish,
    pulseCart,
    updateDate: updateDate,
    categoryArt,
    categories: CATEGORIES
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
