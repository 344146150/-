(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let pageOpen = false;
  let pickerOpen = false;
  let editingId = null;
  let editingError = '';
  let manualError = '';
  let pickerError = '';
  let selectedRecipeIds = new Set();

  function api() {
    return HCF.domain && HCF.domain.shopping ? HCF.domain.shopping : null;
  }

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function fmt(value) {
    return Number.isSafeInteger(value) ? decimal.format(value) : '0';
  }

  function ensureOverlays() {
    if (typeof document === 'undefined') return;
    const shell = $('appShell');
    if (!shell) return;
    if (!$('w4ShoppingPage')) {
      const page = document.createElement('section');
      page.id = 'w4ShoppingPage';
      page.className = 'w4-page';
      page.setAttribute('aria-hidden', 'true');
      page.setAttribute('role', 'dialog');
      page.setAttribute('aria-label', '购物清单');
      page.innerHTML =
        '<div class="w4-page-head">' +
          '<button type="button" class="icon-btn" id="w4BackBtn" aria-label="返回我的">←</button>' +
          '<div class="w4-page-title"><h2>购物清单</h2><p>按菜谱原料扣减小菜园库存后的待买缺口</p></div>' +
          '<button type="button" class="w4-head-btn" id="w4OpenPickerBtn">从菜谱添加</button>' +
        '</div>' +
        '<div class="w4-page-body" id="w4ShoppingBody"></div>';
      shell.appendChild(page);
    }
    if (!$('w4PickerMask')) {
      const mask = document.createElement('div');
      mask.id = 'w4PickerMask';
      mask.className = 'w4-mask';
      mask.hidden = true;
      shell.appendChild(mask);
    }
    if (!$('w4PickerSheet')) {
      const sheet = document.createElement('section');
      sheet.id = 'w4PickerSheet';
      sheet.className = 'sheet w4-picker-sheet';
      sheet.setAttribute('aria-hidden', 'true');
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', '从菜谱添加');
      sheet.innerHTML =
        '<div class="sheet-handle"></div>' +
        '<div class="sheet-head"><h3>从菜谱添加</h3><button type="button" class="icon-btn" id="w4PickerCloseBtn" aria-label="关闭">×</button></div>' +
        '<div class="w4-picker-body" id="w4PickerBody"></div>';
      shell.appendChild(sheet);
    }
  }

  function itemRowHTML(item) {
    const checked = Boolean(item.checked);
    const sourceText = item.manual
      ? '手动添加'
      : '来源：' + ((item.sources || []).length ? item.sources.join(' · ') : '无来源快照');
    const mismatch = item.unitMismatch
      ? '<div class="w4-mismatch">单位差异：小菜园库存为“' + esc(item.pantryUnit) + '”，按“' + esc(item.unit) + '”列为缺口，不换算</div>'
      : '';
    const editForm = editingId === item.id
      ? '<form class="w4-edit-form" data-w4-edit-form="' + esc(item.id) + '">' +
          '<input id="w4EditAmount" readonly inputmode="none" aria-haspopup="dialog" data-pad="修改采购数量" autocomplete="off" value="' + esc(fmt(item.amount)) + '" aria-label="修改 ' + esc(item.name) + ' 的数量">' +
          '<button type="submit" class="w4-small-btn is-primary">保存</button>' +
          '<button type="button" class="w4-small-btn" data-w4-cancel-edit>取消</button>' +
          (editingError ? '<p class="w4-error">' + esc(editingError) + '</p>' : '') +
        '</form>'
      : '';
    return '<article class="w4-item' + (checked ? ' is-checked' : '') + (item.manual ? ' is-manual' : '') + (item.unitMismatch ? ' has-mismatch' : '') + '" data-w4-item="' + esc(item.id) + '">' +
      '<button type="button" class="w4-check' + (checked ? ' is-on' : '') + '" role="checkbox" aria-checked="' + checked + '" aria-label="' + (checked ? '标记为未买：' : '标记为已买：') + esc(item.name) + '" data-w4-check="' + esc(item.id) + '"><span></span></button>' +
      '<div class="w4-item-main">' +
        '<div class="w4-item-title">' +
          '<strong>' + esc(item.name) + '</strong>' +
          '<span class="w4-amount">' + (item.amount ? fmt(item.amount) + ' ' + esc(item.unit) : '用量待定') + '</span>' +
          (item.manual ? '<em class="w4-tag is-manual">手动</em>' : '') +
          (checked ? '<em class="w4-tag is-bought">已买</em>' : '') +
        '</div>' +
        '<div class="w4-item-sub">' + esc(sourceText) + '</div>' +
        mismatch +
        editForm +
      '</div>' +
      '<div class="w4-item-actions">' +
        '<button type="button" class="w4-row-btn" data-w4-edit="' + esc(item.id) + '">改数量</button>' +
        '<button type="button" class="w4-row-btn is-danger" data-w4-delete="' + esc(item.id) + '">删除</button>' +
      '</div>' +
    '</article>';
  }

  function invalidRowHTML(item) {
    const sources = (item.sources || []).length ? ' · 来源：' + item.sources.join(' · ') : '';
    return '<article class="w4-invalid-row" data-w4-invalid="' + esc(item.id) + '">' +
      '<div class="w4-item-main">' +
        '<div class="w4-item-title"><strong>' + esc(item.name) + '</strong><span class="w4-amount">' + (item.amount ? fmt(item.amount) + ' ' + esc(item.unit) : '用量待定') + '</span><em class="w4-tag is-invalid">已失效</em></div>' +
        '<div class="w4-invalid-reason">' + esc(item.invalidReason || '需求已变化') + esc(sources) + '</div>' +
      '</div>' +
      '<button type="button" class="w4-row-btn is-danger" data-w4-delete="' + esc(item.id) + '">删除</button>' +
    '</article>';
  }

  function renderPage() {
    if (typeof document === 'undefined' || !pageOpen) return;
    const body = $('w4ShoppingBody');
    const shoppingApi = api();
    if (!body || !shoppingApi) return;
    const model = store.get();
    const items = shoppingApi.decorate(model);
    const active = items.filter(function (item) { return !item.invalid; });
    const invalid = items.filter(function (item) { return item.invalid; });
    const checkedCount = active.filter(function (item) { return item.checked; }).length;

    const stats = '<div class="w4-stats">' +
      '<div><span>待买</span><strong id="w4StatUnchecked">' + (active.length - checkedCount) + '</strong></div>' +
      '<div><span>已买</span><strong id="w4StatChecked">' + checkedCount + '</strong></div>' +
      '<div><span>失效</span><strong id="w4StatInvalid">' + invalid.length + '</strong></div>' +
    '</div>';

    const invalidBanner = invalid.length
      ? '<div class="w4-invalid-banner" id="w4InvalidBanner">' +
          '<div><strong>有 ' + invalid.length + ' 条生成项已变化或不再需要，已标为失效</strong><span>失效项不计入待买，也不会覆盖手动项；可确认后清理。</span></div>' +
          '<button type="button" class="w4-small-btn" data-w4-clear-invalid>清理失效项</button>' +
        '</div>'
      : '';

    const listHTML = active.length
      ? active.map(itemRowHTML).join('')
      : '<div class="w4-empty" id="w4EmptyState"><strong>还没有待买项</strong><span>点右上角“从菜谱添加”，选择一道或多道菜谱生成购物缺口。</span></div>';

    const manualForm =
      '<div class="w4-section-head"><h3>手动添加</h3><span>不会在重新生成时被修改或删除</span></div>' +
      '<form id="w4ManualForm" class="w4-manual-form" novalidate>' +
        '<input id="w4ManualName" name="name" maxlength="20" placeholder="名称，如：纸巾" autocomplete="off">' +
        '<div class="w4-manual-row">' +
          '<input id="w4ManualAmount" name="amount" readonly inputmode="none" aria-haspopup="dialog" data-pad="采购数量" placeholder="数量" autocomplete="off">' +
          '<input id="w4ManualUnit" name="unit" data-units aria-label="单位" aria-haspopup="dialog" readonly inputmode="none" maxlength="10" placeholder="单位（默认克）" value="克" autocomplete="off">' +
        '</div>' +
        '<p class="w4-error" id="w4ManualError"' + (manualError ? '' : ' hidden') + '>' + esc(manualError) + '</p>' +
        '<button type="submit" class="w4-add-btn">＋ 添加到清单</button>' +
      '</form>';

    const invalidSection = invalid.length
      ? '<div class="w4-section-head is-invalid"><h3>失效项</h3><span>' + invalid.length + ' 项</span></div>' +
        '<div class="w4-invalid-list" id="w4InvalidList">' + invalid.map(invalidRowHTML).join('') + '</div>'
      : '';

    if (!$('w4ManualForm')) body.innerHTML = '<div id="w4Active"></div>' + manualForm + '<div id="w4Old"></div>';
    const previousEdit = $('w4EditAmount');
    $('w4Active').innerHTML =
      stats + invalidBanner +
      '<div class="w4-section-head"><h3>采购项</h3><span>' + active.length + ' 项</span></div>' +
      '<div class="w4-list" id="w4List">' + listHTML + '</div>';
    $('w4Old').innerHTML = invalidSection;
    $('w4ManualError').hidden = !manualError;
    $('w4ManualError').textContent = manualError;

    if (editingId) {
      const input = $('w4EditAmount');
      if (input && previousEdit?.form.dataset.w4EditForm === editingId) input.value = previousEdit.value;
      else if (input) { input.focus(); input.select(); }
    }
  }

  function openPage() {
    if (typeof document === 'undefined') return;
    ensureOverlays();
    closePicker();
    editingId = null;
    editingError = '';
    manualError = '';
    pageOpen = true;
    renderPage();
    const page = $('w4ShoppingPage');
    if (page) {
      page.classList.add('open');
      page.setAttribute('aria-hidden', 'false');
    }
  }

  function closePage() {
    closePicker();
    const page = $('w4ShoppingPage');
    if (page) {
      page.classList.remove('open');
      page.setAttribute('aria-hidden', 'true');
    }
    pageOpen = false;
    editingId = null;
    editingError = '';
    manualError = '';
  }

  function renderPicker() {
    if (typeof document === 'undefined' || !pickerOpen) return;
    const body = $('w4PickerBody');
    if (!body) return;
    const model = store.get();
    const recipes = Array.isArray(model.recipes) ? model.recipes : [];
    const rows = recipes.map(function (recipe) {
      const count = Array.isArray(recipe.ingredients) ? recipe.ingredients.length : 0;
      const checked = selectedRecipeIds.has(recipe.id);
      return '<label class="w4-recipe-option' + (checked ? ' is-selected' : '') + '">' +
        '<input type="checkbox" data-w4-recipe="' + esc(recipe.id) + '"' + (checked ? ' checked' : '') + '>' +
        '<span class="w4-recipe-check" aria-hidden="true"></span>' +
        '<span class="w4-recipe-text"><strong>' + esc(recipe.name || '未命名菜品') + '</strong><small>' + (count ? count + ' 种原料' : '暂无原料') + '</small></span>' +
      '</label>';
    }).join('');
    body.innerHTML =
      '<p class="w4-picker-hint">优先采用本次做饭的用量。未填用量时，仅列出小菜园缺少的原材料，数量待定。</p>' +
      (recipes.length
        ? '<div class="w4-picker-tools"><span id="w4PickerCount">已选 ' + selectedRecipeIds.size + ' 道</span><button type="button" class="w4-link" id="w4PickerSelectAll">全选</button><button type="button" class="w4-link" id="w4PickerClearAll">清空</button></div>' +
          '<div class="w4-recipe-list">' + rows + '</div>'
        : '<div class="empty-card"><strong>还没有菜谱</strong>先在首页写一道新菜，再回来生成购物清单。</div>') +
      '<p class="w4-error" id="w4PickerError"' + (pickerError ? '' : ' hidden') + '>' + esc(pickerError) + '</p>' +
      '<div class="w4-picker-actions">' +
        '<button type="button" class="primary-btn" id="w4GenerateBtn">生成清单</button>' +
        '<button type="button" class="text-btn" id="w4PickerCancelBtn">取消</button>' +
      '</div>';
  }

  function openPicker() {
    if (typeof document === 'undefined') return;
    ensureOverlays();
    if (!pageOpen) openPage();
    const model = store.get();
    const recipes = Array.isArray(model.recipes) ? model.recipes : [];
    const sourceNames = new Set();
    (model.shopping || []).forEach(function (item) {
      if (item.manual || item.invalid) return;
      (item.sources || []).forEach(function (name) { sourceNames.add(String(name).trim()); });
    });
    selectedRecipeIds = new Set(recipes.filter(function (recipe) {
      return sourceNames.has(String(recipe.name || '').trim());
    }).map(function (recipe) { return recipe.id; }));
    pickerError = '';
    pickerOpen = true;
    renderPicker();
    const mask = $('w4PickerMask');
    const sheet = $('w4PickerSheet');
    if (mask) {
      mask.hidden = false;
      mask.classList.add('open');
    }
    if (sheet) {
      sheet.classList.add('open');
      sheet.setAttribute('aria-hidden', 'false');
      sheet.scrollTop = 0;
    }
  }

  function closePicker() {
    const mask = $('w4PickerMask');
    const sheet = $('w4PickerSheet');
    if (mask) {
      mask.classList.remove('open');
      mask.hidden = true;
    }
    if (sheet) {
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
    }
    pickerOpen = false;
    pickerError = '';
  }

  function updatePickerSelection() {
    const model = store.get();
    const recipes = Array.isArray(model.recipes) ? model.recipes : [];
    selectedRecipeIds = new Set();
    document.querySelectorAll('#w4PickerBody [data-w4-recipe]').forEach(function (input) {
      if (input.checked) selectedRecipeIds.add(input.dataset.w4Recipe);
      const label = input.closest('.w4-recipe-option');
      if (label) label.classList.toggle('is-selected', input.checked);
    });
    const count = $('w4PickerCount');
    if (count) count.textContent = '已选 ' + selectedRecipeIds.size + ' 道';
    if (selectedRecipeIds.size) {
      pickerError = '';
      const error = $('w4PickerError');
      if (error) error.hidden = true;
    }
    void recipes;
  }

  function submitGenerate() {
    const shoppingApi = api();
    if (!shoppingApi) return;
    if (!selectedRecipeIds.size) {
      pickerError = '请至少选择一道菜谱';
      renderPicker();
      return;
    }
    const result = shoppingApi.generate(store.get(), Array.from(selectedRecipeIds));
    if (!result.ok) {
      pickerError = result.error || '生成失败';
      renderPicker();
      return;
    }
    store.commit();
    closePicker();
    editingId = null;
    editingError = '';
    manualError = '';
    renderPage();
    let message = '清单已生成：' + result.addedCount + ' 项新增，' + result.retainedCount + ' 项沿用';
    if (result.invalidatedCount) message += '，' + result.invalidatedCount + ' 项已失效';
    if (result.manualConflictCount) message += '，' + result.manualConflictCount + ' 项手动项已保留';
    HCF.app.toast(message);
  }

  function handlePageClick(event) {
    if (event.target.closest('#w4BackBtn')) {
      closePage();
      return;
    }
    if (event.target.closest('#w4OpenPickerBtn')) {
      openPicker();
      return;
    }
    const check = event.target.closest('[data-w4-check]');
    if (check) {
      const shoppingApi = api();
      const itemId = check.dataset.w4Check;
      const item = shoppingApi.findItem(store.get(), itemId);
      if (!item) return;
      const result = shoppingApi.setChecked(store.get(), itemId, !item.checked);
      if (!result.ok) {
        HCF.app.toast(result.error || '操作失败');
        return;
      }
      store.commit();
      HCF.app.toast(result.item.checked ? '已标记为已买' : '已标记为未买');
      return;
    }
    const edit = event.target.closest('[data-w4-edit]');
    if (edit) {
      editingId = edit.dataset.w4Edit;
      editingError = '';
      renderPage();
      return;
    }
    if (event.target.closest('[data-w4-cancel-edit]')) {
      editingId = null;
      editingError = '';
      renderPage();
      return;
    }
    const remove = event.target.closest('[data-w4-delete]');
    if (remove) {
      const result = api().removeItem(store.get(), remove.dataset.w4Delete);
      if (!result.ok) {
        HCF.app.toast(result.error || '删除失败');
        return;
      }
      if (editingId === remove.dataset.w4Delete) {
        editingId = null;
        editingError = '';
      }
      store.commit();
      HCF.app.toast('已删除购物项');
      return;
    }
    if (event.target.closest('[data-w4-clear-invalid]')) {
      const result = api().clearInvalid(store.get());
      store.commit();
      HCF.app.toast('已清理 ' + result.removed + ' 条失效项');
    }
  }

  function handlePageSubmit(event) {
    const shoppingApi = api();
    if (!shoppingApi) return;
    const form = event.target;
    if (form.id === 'w4ManualForm') {
      event.preventDefault();
      const name = $('w4ManualName') ? $('w4ManualName').value : '';
      const amountText = $('w4ManualAmount') ? $('w4ManualAmount').value : '';
      const unit = $('w4ManualUnit') ? $('w4ManualUnit').value : '';
      const result = shoppingApi.addManual(store.get(), { name: name, unit: unit, amountText: amountText });
      if (!result.ok) {
        manualError = result.error || '添加失败';
        renderPage();
        return;
      }
      manualError = '';
      form.reset();
      store.commit();
      renderPage();
      HCF.app.toast('已添加到购物清单');
      return;
    }
    if (form.matches && form.matches('[data-w4-edit-form]')) {
      event.preventDefault();
      const itemId = form.dataset.w4EditForm;
      const input = $('w4EditAmount');
      const result = shoppingApi.updateAmount(store.get(), itemId, input ? input.value : '');
      if (!result.ok) {
        editingError = result.error || '修改失败';
        renderPage();
        return;
      }
      editingId = null;
      editingError = '';
      store.commit();
      renderPage();
      HCF.app.toast('数量已更新');
    }
  }

  function handlePickerClick(event) {
    if (event.target.closest('#w4PickerCloseBtn') || event.target.closest('#w4PickerCancelBtn')) {
      closePicker();
      return;
    }
    if (event.target.closest('#w4PickerSelectAll')) {
      const model = store.get();
      selectedRecipeIds = new Set((model.recipes || []).map(function (recipe) { return recipe.id; }));
      pickerError = '';
      renderPicker();
      return;
    }
    if (event.target.closest('#w4PickerClearAll')) {
      selectedRecipeIds = new Set();
      pickerError = '';
      renderPicker();
      return;
    }
    if (event.target.closest('#w4GenerateBtn')) submitGenerate();
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = (context && context.model) || store.get();
    const shoppingApi = api();
    if (!shoppingApi) return '';
    const summary = shoppingApi.summary(model);
    const hasItems = summary.active > 0;
    const detail = hasItems
      ? '待买 ' + summary.unchecked + ' 项 · 已买 ' + summary.checked + ' 项' + (summary.manual ? ' · 手动 ' + summary.manual + ' 项' : '')
      : '还没有待买项，从菜谱生成试试';
    const sub = summary.invalid
      ? summary.invalid + ' 条生成项已失效，请打开清单处理'
      : '按名称 + 单位合并需求，扣减小菜园库存后只列缺口';
    return '<section class="w4-me-card">' +
      '<div class="w4-me-main">' +
        '<span class="w4-kicker">购物清单</span>' +
        '<strong id="w4MeSummary">' + esc(detail) + '</strong>' +
        '<small>' + esc(sub) + '</small>' +
      '</div>' +
      '<div class="w4-me-actions">' +
        '<button type="button" class="w4-pill-btn" data-w4-open-shopping>打开清单</button>' +
        '<button type="button" class="w4-pill-btn is-primary" data-w4-open-picker>从菜谱生成</button>' +
      '</div>' +
    '</section>';
  }

  function handleMeClick(event) {
    if (event.target.closest('[data-w4-open-shopping]')) {
      openPage();
      return;
    }
    if (event.target.closest('[data-w4-open-picker]')) {
      openPage();
      openPicker();
    }
  }

  function render() {
    if (typeof document === 'undefined') return;
    if (pageOpen && !pickerOpen) renderPage();
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    ensureOverlays();
    const meView = $('view-me');
    if (meView) meView.addEventListener('click', handleMeClick);
    const page = $('w4ShoppingPage');
    if (page) {
      page.addEventListener('click', handlePageClick);
      page.addEventListener('submit', handlePageSubmit);
      page.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && editingId) {
          editingId = null;
          editingError = '';
          renderPage();
        }
      });
    }
    const pickerMask = $('w4PickerMask');
    if (pickerMask) pickerMask.addEventListener('click', closePicker);
    const pickerSheet = $('w4PickerSheet');
    if (pickerSheet) {
      pickerSheet.addEventListener('click', handlePickerClick);
      pickerSheet.addEventListener('change', function (event) {
        if (event.target && event.target.matches && event.target.matches('[data-w4-recipe]')) updatePickerSelection();
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (pickerOpen) {
        closePicker();
        return;
      }
      if (pageOpen) closePage();
    });
    HCF.events.on('shopping:open', function () { openPage(); });
    mounted = true;
  }

  if (HCF.slots) {
    HCF.slots.register('me.shopping', renderSlot, { owner: 'W4', priority: 0 });
  }

  HCF.registerModule('views.shopping', {
    owner: 'W4',
    ready: true,
    mount: mount,
    render: render,
    renderSlot: renderSlot,
    openPage: openPage,
    closePage: closePage,
    openPicker: openPicker,
    closePicker: closePicker,
    isOpen: function () { return pageOpen; },
    isPickerOpen: function () { return pickerOpen; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
