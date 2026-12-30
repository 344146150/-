(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  const {CATEGORIES,categoryFor} = HCF.domain.pantry;
  let filter = '全部';
  let pickedCategory = '';

  function categories(selected, filters = false) {
    const choices = filters ? ['全部',...CATEGORIES] : CATEGORIES;
    return choices.map(label => '<button type="button" data-' + (filters ? 'filter' : 'stock-category') +
      '="' + label + '" aria-pressed="' + (label === selected) + '">' + label + '</button>').join('');
  }

  let editingStockId = null;
  let addingStock = false;
  let newStockDraft = null;
  let formReady = false;
  let pendingConfirm = null;

  let sorting = false;
  const pictures = [
    [/西兰花/,'broccoli'], [/玉米馒头/,'corn-bun'], [/水面筋/,'wheat-gluten'],
    [/包菜/,'round-cabbage'], [/甜玉米/,'sweet-corn'], [/秋葵/,'okra'], [/紫菜/,'laver'],
    [/螺丝椒|辣椒|线椒|尖椒/,'chilli'], [/青椒|彩椒|甜椒/,'pepper'],
    [/莴苣|莴笋/,'celtuce'], [/西葫芦/,'zucchini'], [/豆腐/,'tofu'],
    [/杏鲍菇/,'king'], [/鹿茸菇|蟹味菇/,'antler'], [/蘑|菇|菌/,'mushroom'],
    [/土豆|马铃薯/,'potato'], [/葱花|小葱/,'scallion'], [/葱/,'spring-onion'],
    [/蒜/,'garlic'], [/姜/,'ginger'], [/娃娃菜|白菜/,'cabbage'], [/木耳/,'fungus'],
    [/牛排/,'steak'], [/肉丸|牛筋丸|牛肉丸/,'balls'], [/生菜/,'lettuce'],
    [/火腿|香肠/,'ham'], [/胡萝卜/,'carrot'], [/荷兰豆/,'snow-pea'], [/虾/,'shrimp'],
    [/蛏子|蛤蜊/,'clam'], [/豆芽/,'sprouts'], [/豌豆叶|豌豆尖/,'pea-leaf'],
    [/韭菜/,'chives'], [/香菜/,'cilantro'], [/黄瓜/,'cucumber'], [/米饭|大米/,'rice'],
    [/鸡蛋|鸭蛋/,'egg'], [/盐水鸭/,'duck-salt'], [/烧鸭|烤鸭|鸭腿/,'duck-roast'],
    [/琵琶腿|鸡腿/,'drumstick'], [/鱼/,'fish'], [/肉片|肉卷/,'slices'],
    [/西红柿|番茄/,'tomato'], [/车厘子|樱桃/,'cherry'], [/面条|挂面/,'noodles']
  ];
  const fallback = {肉:'pork',菜:'bokchoy',调料:'seasoning',水果:'fruit',零食:'snack'};

  function iconFor(item) {
    return pictures.find(([match]) => match.test(item.name))?.[1] || fallback[categoryFor(item)] || 'bokchoy';
  }

  function stockCard(item, i, group) {
    const icon = iconFor(item);
    const esc = store.util.escapeHtml;
    const name = esc(item.name);
    const amount = item.amount == null ? '' : decimal.format(item.amount) + ' ' + item.unit;
    const label = item.staple ? (item.amount ? '常备 · ' + amount : '常备') : amount;
    const card = `<button class="stock-card ${item.staple ? 'is-staple' : item.amount ? '' : 'depleted'}"
      data-stock-id="${esc(item.id)}" aria-label="编辑 ${name}，${esc(label)}">
      <img src="assets/pantry/${icon}.png" alt=""><span class="stock-name">${name}</span>
      <b class="stock-amount">${esc(label)}</b></button>`;
    if (!sorting || group.length < 2) return card;
    return `<div class="stock-sort">${card}<div>
      <button data-move="up" aria-label="前移${name}" ${i ? '' : 'disabled'}>←</button>
      <button data-move="down" aria-label="后移${name}" ${i+1 < group.length ? '' : 'disabled'}>→</button>
      </div></div>`;
  }

  function moveStock(button) {
    const card = button.closest('.stock-sort');
    const other = button.dataset.move === 'up' ? card.previousElementSibling : card.nextElementSibling;
    if (!other) return;
    const next = store.util.clone(store.get());
    const items = next.pantry;
    const [a,b] = [card,other].map(el => items.findIndex(row => row.id === el.querySelector('[data-stock-id]').dataset.stockId));
    if (a < 0 || b < 0) return;
    [items[a],items[b]] = [items[b],items[a]];
    if (!store.commitMeal(next)) HCF.app.toast('未能保存顺序，请重试');
  }

  function cartCount() {
    return Object.keys(store.get().prefs.cart || {}).length;
  }

  function ensureForm() {
    if (formReady || typeof document === 'undefined') return;
    const form = $('stockForm');
    if (!form) return;
    const nameInput = form.elements.name;
    const amountInput = form.elements.amount;
    const removeButton = $('removeStock');
    const submitButton = form.querySelector('button[type="submit"]');
    form.noValidate = true;

    const stapleLabel = document.createElement('label');
    stapleLabel.className = 'w1-staple-toggle';
    stapleLabel.innerHTML = '<input type="checkbox" name="staple"><span><strong>常备食材</strong><small>家中总有，不参与缺货和扣减；数量可留空</small></span>';

    const hint = document.createElement('p');
    hint.id = 'w1StockHint';
    hint.className = 'w1-stock-hint';
    hint.hidden = true;

    const warning = document.createElement('div');
    warning.id = 'w1StockWarning';
    warning.className = 'w1-warning';
    warning.hidden = true;

    form.insertBefore(stapleLabel, submitButton);
    form.insertBefore(hint, submitButton);
    form.insertBefore(warning, submitButton);
    amountInput.required = false;

    nameInput.addEventListener('input', syncAutocomplete);
    nameInput.addEventListener('compositionend', syncAutocomplete);
    nameInput.addEventListener('change', syncAutocomplete);
    form.addEventListener('submit', saveStock);
    if (removeButton) removeButton.addEventListener('click', removeStock);
    if ($('closeStockBtn')) $('closeStockBtn').addEventListener('click', function () { HCF.app.closeSheets(); });
    warning.addEventListener('click', function (event) {
      if (event.target.closest('[data-w1-confirm]')) {
        const callback = pendingConfirm;
        hideWarning();
        if (callback) callback();
      } else if (event.target.closest('[data-w1-cancel]')) {
        hideWarning();
      }
    });
    formReady = true;
  }

  function showHint(message) {
    const hint = $('w1StockHint');
    if (!hint) return;
    hint.textContent = message || '';
    hint.hidden = !message;
  }

  function showWarning(message, confirmLabel, callback) {
    const warning = $('w1StockWarning');
    if (!warning) return;
    pendingConfirm = callback;
    warning.innerHTML = '<p>' + store.util.escapeHtml(message) + '</p><div class="w1-warning-actions"><button type="button" class="ghost-btn" data-w1-cancel>取消</button><button type="button" class="primary-btn w1-mini-primary" data-w1-confirm>' + store.util.escapeHtml(confirmLabel) + '</button></div>';
    warning.hidden = false;
  }

  function hideWarning() {
    const warning = $('w1StockWarning');
    if (warning) {
      warning.hidden = true;
      warning.innerHTML = '';
    }
    pendingConfirm = null;
  }

  function fillStock(item) {
    const form = $('stockForm');
    editingStockId = item.id || null;
    pickedCategory = item.category;
    form.elements.amount.value = item.amountText;
    form.elements.unit.value = item.unit;
    form.elements.staple.checked = item.staple;
    $('stockTitle').textContent = editingStockId ? '修改食材库存' : '添加食材';
    $('removeStock').hidden = !editingStockId;
    $('stockCategories').innerHTML = categories(pickedCategory || categoryFor({name:form.elements.name.value}));
  }

  function editStock(item) {
    fillStock({
      id: item.id, category: categoryFor(item), unit: item.unit, staple: Boolean(item.staple),
      amountText: item.amount == null ? '' : decimal.format(item.amount)
    });
  }

  function syncAutocomplete(event) {
    if (event.isComposing) return;
    hideWarning();
    if (!addingStock) return;
    const form = $('stockForm');
    const name = HCF.domain.pantry.normalizeName(form.elements.name.value);
    const existing = store.get().pantry.find(item => item.name === name);
    if (existing) {
      if (existing.id === editingStockId) return;
      if (!editingStockId) newStockDraft = readForm();
      editStock(existing);
      showHint('已找到“' + name + '”，沿用单位“' + existing.unit + '”。请填写调整后的总量。');
    } else {
      if (editingStockId) fillStock(newStockDraft);
      if (!pickedCategory) $('stockCategories').innerHTML = categories(categoryFor({name}));
      showHint('');
    }
  }

  function render() {
    if (typeof document === 'undefined') return;
    ensureForm();
    const model = store.get();
    $('stockFilters').innerHTML = categories(filter,true);
    const query = $('gardenSearch').value.trim();
    const items = model.pantry.filter(item => (filter === '全部' || categoryFor(item) === filter) && item.name.includes(query));
    const available = items.filter(function (item) { return item.staple || item.amount > 0; }).length;
    if ($('gardenCount')) $('gardenCount').textContent = (query ? '匹配 ' : '现有 ') + available + ' 种食材' + (filter==='全部'?'':' · '+filter);
    const shop = $('gardenShop');
    if (shop) {
      shop.onclick = () => HCF.views.shopping.openPage();
      shop.querySelector('b').textContent = HCF.domain.shopping?.summary(model).unchecked || '';
    }
    if ($('gardenNote')) {
      $('gardenNote').textContent = items.length
        ? '点击食材卡片可修改库存。常备食材可留空数量，不参与缺货和扣减。'
        : (filter === '全部' ? '小菜园还是空的，先添加家里的食材吧。' : '这个分类还没有食材。');
    }
    if(query && !items.length) $('gardenNote').textContent='没有找到匹配的食材。';
    if ($('gardenReturnCart')) $('gardenReturnCart').hidden = cartCount() === 0;
    $('sortStock').textContent = sorting ? '完成排序' : '调整顺序';
    $('sortStock').setAttribute('aria-pressed',sorting);
    const groups = [[],[],[]];
    for (const item of items) groups[item.staple ? 1 : item.amount ? 0 : 2].push(item);
    $('gardenGrid').innerHTML = groups.map((group,i) => {
      if (!group.length) return '';
      return `<section class="stock-group"><h4>${['有库存','常备食材','已用完'][i]}<small>${group.length} 种</small></h4>
        <div class="garden-grid">${group.map(stockCard).join('')}</div></section>`;
    }).join('');
  }

  function openStock(id) {
    ensureForm();
    const model = store.get();
    const item = id ? model.pantry.find(function (entry) { return entry.id === id; }) : null;
    if (id && !item) return;
    addingStock = !item;
    newStockDraft = null;
    const form = $('stockForm');
    form.reset();
    form.elements.amount.required = false;
    if (item) {
      form.elements.name.value = item.name;
      editStock(item);
    } else {
      fillStock({category: filter === '全部' ? '' : filter, amountText: '', staple: false, unit: HCF.domain.pantry.DEFAULT_UNIT});
    }
    hideWarning();
    showHint('');
    HCF.app.openSheet('stockSheet');
  }

  function readForm() {
    const form = $('stockForm');
    return {
      name: form.elements.name.value,
      category: pickedCategory,
      amountText: form.elements.amount.value,
      unit: form.elements.unit.value,
      staple: form.elements.staple.checked
    };
  }

  function performSave(input) {
    const model = store.get();
    const wasEditing = Boolean(editingStockId);
    const result = HCF.domain.pantry.upsert(model, input, editingStockId);
    if (!result.ok) {
      showHint(result.error);
      HCF.app.toast(result.error);
      return false;
    }
    if (filter !== '全部') filter = result.item.category;
    store.commit();
    HCF.events.emit('pantry:changed', {
      reason: wasEditing ? 'update' : 'add',
      item: result.item,
      updatedRecipes: result.updatedRecipes || 0
    });
    HCF.app.closeSheets();
    HCF.app.toast(result.updatedRecipes ? '食材库存已保存，已同步菜谱原料' : '食材库存已保存');
    if (HCF.views.recipes && HCF.views.recipes.resumeDraft) HCF.views.recipes.resumeDraft();
    return true;
  }

  function saveStock(event) {
    event.preventDefault();
    const input = readForm();
    const model = store.get();
    const validation = HCF.domain.pantry.validateInput(model, input, editingStockId);
    if (!validation.ok) {
      showHint(validation.error);
      HCF.app.toast(validation.error);
      return;
    }
    if (editingStockId) {
      const existing = model.pantry.find(function (item) { return item.id === editingStockId; });
      if (existing) {
        const used = HCF.domain.pantry.usedByRecipes(model, existing.name, existing.unit);
        const identityChanged = existing.name !== validation.value.name || existing.unit !== validation.value.unit;
        if (used.length && identityChanged) {
          showWarning(
            '“' + existing.name + '”已被 ' + used.length + ' 道菜使用。保存后将同步更新菜谱原料的名称或单位。',
            '确认修改并同步',
            function () { performSave(input); }
          );
          return;
        }
      }
    }
    performSave(input);
  }

  function performRemove() {
    const result = HCF.domain.pantry.remove(store.get(), editingStockId);
    if (!result.ok) {
      HCF.app.toast(result.error);
      return;
    }
    editingStockId = null;
    store.commit();
    HCF.events.emit('pantry:changed', { reason: 'delete', item: result.item, updatedRecipes: 0 });
    HCF.app.closeSheets();
    HCF.app.toast('食材已移除');
  }

  function removeStock() {
    if (!editingStockId) return;
    const model = store.get();
    const existing = model.pantry.find(function (item) { return item.id === editingStockId; });
    if (!existing) return;
    const used = HCF.domain.pantry.usedByRecipes(model, existing.name, existing.unit);
    if (used.length) {
      showWarning(
        '“' + existing.name + '”已被 ' + used.length + ' 道菜使用。删除后菜谱原料会保留并视为缺失，确认删除？',
        '确认删除',
        performRemove
      );
      return;
    }
    performRemove();
  }

  function mount() {
    ensureForm();
    $('gardenSearch').oninput = render;
    $('stockCategories').onclick = e => {
      if (!e.target.dataset.stockCategory) return;
      pickedCategory = e.target.dataset.stockCategory;
      $('stockCategories').innerHTML = categories(pickedCategory);
    };
    $('stockFilters').onclick = e => {
      if (!e.target.dataset.filter) return;
      filter = e.target.dataset.filter;
      render();
    };
    const view = $('view-pantry');
    if (!view) return;
    view.addEventListener('click', function (event) {
      if (event.target.closest('#sortStock')) { sorting = !sorting; $('gardenSearch').value=''; $('gardenSearch').disabled=sorting; render(); return; }
      const move = event.target.closest('[data-move]');
      if (move) { moveStock(move); return; }
      const card = event.target.closest('[data-stock-id]');
      if (card) { openStock(card.dataset.stockId); return; }
      if (event.target.closest('#addStock')) openStock();
    });
  }

  HCF.registerModule('views.pantry', {
    owner: 'W1',
    mount: mount,
    render: render,
    iconFor, openStock: openStock
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
