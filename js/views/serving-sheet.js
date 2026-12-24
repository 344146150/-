(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let active = null;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function servingsApi() {
    return HCF.domain && HCF.domain.servings ? HCF.domain.servings : null;
  }

  function validDate(value) {
    const text = store.util.toText(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const parts = text.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return date.getFullYear() === parts[0] && date.getMonth() === parts[1] - 1 && date.getDate() === parts[2];
  }

  function todayDate() {
    const api = servingsApi();
    return api ? api.localDate(new Date()) : store.util.localDate(new Date());
  }

  function ensureOverlays() {
    if (typeof document === 'undefined') return;
    if ($('w3ServingMask') && $('w3ServingSheet')) return;
    const shell = $('appShell');
    if (!shell) return;
    const mask = document.createElement('div');
    mask.id = 'w3ServingMask';
    mask.className = 'w3-mask w3-serving-mask';
    mask.hidden = true;
    const sheet = document.createElement('section');
    sheet.id = 'w3ServingSheet';
    sheet.className = 'sheet w3-sheet w3-serving-sheet';
    sheet.setAttribute('aria-hidden', 'true');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', '这顿吃了多少');
    sheet.innerHTML = '<div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h3>这顿吃了多少</h3><button type="button" class="icon-btn" id="w3ServingClose" aria-label="关闭">×</button></div>' +
      '<div class="w3-sheet-body" id="w3ServingBody"></div>';
    shell.appendChild(mask);
    shell.appendChild(sheet);
  }

  function showOverlay() {
    const mask = $('w3ServingMask');
    const sheet = $('w3ServingSheet');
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

  function hideOverlay() {
    const mask = $('w3ServingMask');
    const sheet = $('w3ServingSheet');
    if (mask) {
      mask.classList.remove('open');
      mask.hidden = true;
    }
    if (sheet) {
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
    }
  }

  function showError(message) {
    const error = $('w3ServingError');
    if (!error) return;
    error.textContent = message || '';
    error.hidden = !message;
  }

  function renderForm() {
    const body = $('w3ServingBody');
    if (!body || !active) return;
    const densityText = active.density === null
      ? '未填热量密度'
      : '热量密度 ' + decimal.format(active.density) + ' 千卡/100克';
    const densityHint = active.density === null
      ? '<p class="w3-hint is-warn">这道菜未填热量密度，无法按重量换算；请改填总热量，或保存为未填。</p>'
      : '<p class="w3-hint">按重量换算：重量 × ' + decimal.format(active.density) + ' ÷ 100 自动计算热量；也可以直接填总热量（二选一）。</p>';
    body.innerHTML =
      '<div class="w3-serving-recipe"><strong>' + esc(active.recipeName) + '</strong><span>' + esc(densityText) + '</span></div>' +
      '<label class="w3-field">食用日期<input type="date" id="w3ServingDate" value="' + esc(active.date) + '"></label>' +
      '<label class="w3-field">食用重量（克）<input id="w3ServingWeight" inputmode="decimal" autocomplete="off" placeholder="例如 200"></label>' +
      '<label class="w3-field">总热量（千卡）<input id="w3ServingKcal" inputmode="decimal" autocomplete="off" placeholder="例如 400"></label>' +
      densityHint +
      '<div class="w3-serving-preview" id="w3ServingPreview">重量和总热量二选一；都空将保存为未填</div>' +
      '<p class="w3-error" id="w3ServingError" hidden></p>' +
      '<div class="w3-fixed-actions">' +
        '<button type="button" class="primary-btn" id="w3ServingSave">保存记录</button>' +
        '<div class="w3-sheet-secondary-actions">' +
          '<button type="button" class="ghost-btn" id="w3ServingSaveUnfilled">保存为未填</button>' +
          '<button type="button" class="ghost-btn" id="w3ServingSkip">跳过</button>' +
        '</div>' +
      '</div>';
    updatePreview();
  }

  function setPreview(message, isError) {
    const preview = $('w3ServingPreview');
    if (!preview) return;
    preview.textContent = message;
    preview.classList.toggle('is-error', Boolean(isError));
  }

  function updatePreview() {
    if (!active) return;
    const weightInput = $('w3ServingWeight');
    const kcalInput = $('w3ServingKcal');
    if (!weightInput || !kcalInput) return;
    const weightText = weightInput.value.trim();
    const kcalText = kcalInput.value.trim();
    showError('');
    if (!weightText && !kcalText) {
      setPreview('将保存为未填：计入条数与来源，不计入已知热量', false);
      return;
    }
    if (weightText && kcalText) {
      setPreview('重量和总热量只能填写一项（二选一）', true);
      return;
    }
    if (kcalText) {
      let kcal;
      try {
        kcal = decimal.parse(kcalText);
      } catch (_) {
        setPreview('请输入有效的非负热量（最多 3 位小数）', true);
        return;
      }
      if (kcal < 0) {
        setPreview('总热量不能为负数', true);
        return;
      }
      setPreview('手动总热量：' + decimal.format(kcal) + ' 千卡', false);
      return;
    }
    let weight;
    try {
      weight = decimal.parse(weightText);
    } catch (_) {
      setPreview('请输入有效的非负重量（最多 3 位小数）', true);
      return;
    }
    if (weight < 0) {
      setPreview('食用重量不能为负数', true);
      return;
    }
    if (active.density === null) {
      setPreview('未填热量密度，无法按重量换算；请改填总热量，或保存为未填', true);
      return;
    }
    const api = servingsApi();
    const kcal = api ? api.kcalFromWeight(weight, active.density) : null;
    setPreview('重量换算：' + decimal.format(weight) + ' 克 × ' + decimal.format(active.density) + ' ÷ 100 = ' + (kcal === null ? '' : decimal.format(kcal)) + ' 千卡', false);
  }

  function open(detail) {
    if (typeof document === 'undefined') return false;
    ensureOverlays();
    const source = detail || {};
    const model = store.get();
    let batch = null;
    let recipeName = store.util.toText(source.recipeName);
    let density = null;
    const batchId = store.util.toText(source.batchId);
    if (batchId) {
      batch = (model.batches || []).find(function (item) { return item.id === batchId; }) || null;
      if (!batch) {
        HCF.app.toast('做饭批次不存在');
        return false;
      }
      recipeName = store.util.toText(batch.recipeName) || recipeName;
      if (Number.isSafeInteger(batch.kcalPer100g) && batch.kcalPer100g >= 0) density = batch.kcalPer100g;
    }
    if (!recipeName) {
      HCF.app.toast('缺少来源菜名');
      return false;
    }
    const requestedDate = store.util.toText(source.date);
    const date = validDate(requestedDate) ? requestedDate : todayDate();
    active = {
      batchId: batch ? batch.id : null,
      recipeName: recipeName,
      density: density,
      date: date
    };
    renderForm();
    showOverlay();
    return true;
  }

  function close() {
    hideOverlay();
    active = null;
  }

  function submit(saveAsUnfilled) {
    if (!active) return false;
    const api = servingsApi();
    const weightInput = $('w3ServingWeight');
    const kcalInput = $('w3ServingKcal');
    const dateInput = $('w3ServingDate');
    if (!api || !weightInput || !kcalInput || !dateInput) return false;
    const input = {
      batchId: active.batchId,
      recipeName: active.recipeName,
      date: dateInput.value
    };
    if (saveAsUnfilled) {
      input.weightText = '';
      input.kcalText = '';
      input.source = 'unfilled';
    } else {
      input.weightText = weightInput.value.trim();
      input.kcalText = kcalInput.value.trim();
    }
    const check = api.validateInput(store.get(), input);
    if (!check.ok) {
      showError(check.error);
      return false;
    }
    const value = check.value;
    HCF.events.emit('serving:add', {
      batchId: value.batchId,
      recipeName: value.recipeName,
      date: value.date,
      weight: value.weight,
      kcal: value.kcal,
      source: value.source
    });
    close();
    HCF.app.toast(value.source === 'unfilled' ? '已记录为未填' : '已记录这顿食用量');
    return true;
  }

  function handleSheetClick(event) {
    if (event.target.closest('#w3ServingClose') || event.target.closest('#w3ServingSkip')) {
      close();
      return;
    }
    if (event.target.closest('#w3ServingSave')) {
      submit(false);
      return;
    }
    if (event.target.closest('#w3ServingSaveUnfilled')) {
      submit(true);
    }
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    ensureOverlays();
    const mask = $('w3ServingMask');
    if (mask) mask.addEventListener('click', close);
    const sheet = $('w3ServingSheet');
    if (sheet) {
      sheet.addEventListener('click', handleSheetClick);
      sheet.addEventListener('input', function (event) {
        if (event.target && (event.target.id === 'w3ServingWeight' || event.target.id === 'w3ServingKcal')) {
          updatePreview();
        }
      });
      sheet.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && event.target && (event.target.id === 'w3ServingWeight' || event.target.id === 'w3ServingKcal')) {
          event.preventDefault();
          submit(false);
        }
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      const servingSheet = $('w3ServingSheet');
      if (servingSheet && servingSheet.classList.contains('open')) close();
    });
    HCF.events.on('serving:open', function (detail) { open(detail || {}); });
    HCF.events.on('serving:add', function (detail) {
      const api = servingsApi();
      if (!api) return;
      const result = api.add(store.get(), detail || {});
      if (!result.ok) {
        HCF.app.toast(result.error || '保存食用记录失败');
        return;
      }
      store.commit();
      HCF.events.emit('serving:added', { serving: result.serving });
    });
    HCF.events.on('serving:delete', function (detail) {
      const api = servingsApi();
      if (!api) return;
      const result = api.remove(store.get(), detail && detail.servingId);
      if (!result.ok) {
        HCF.app.toast(result.error || '食用记录不存在');
        return;
      }
      store.commit();
      HCF.app.toast('已删除食用记录，库存未变动');
    });
    mounted = true;
  }

  function render() {}

  HCF.registerModule('views.servingSheet', {
    owner: 'W3',
    ready: true,
    mount: mount,
    render: render,
    open: open,
    close: close,
    submit: submit,
    isOpen: function () {
      const sheet = typeof document !== 'undefined' ? $('w3ServingSheet') : null;
      return Boolean(sheet && sheet.classList.contains('open'));
    }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
