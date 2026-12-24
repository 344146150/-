(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const batches = HCF.domain.batches;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let activeCookRecipeId = null;
  let pendingCover = null;
  let coverToken = 0;
  let savingCook = false;
  let activeBatchId = null;
  let batchCoverToken = 0;
  let batchPhotoUrl = null;
  let activeDeleteBatchId = null;
  let deleting = false;
  let deletePlan = null;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function fmt(value) {
    return decimal.format(value);
  }

  function kcalText(recipe) {
    if (!recipe || recipe.kcalPer100g === null || recipe.kcalPer100g === undefined) return '未填';
    return fmt(recipe.kcalPer100g) + ' 千卡/100克';
  }

  function createOverlay(maskId, sheetId, options) {
    if ($(maskId) && $(sheetId)) return;
    const shell = $('appShell');
    if (!shell) return;
    const opts = options || {};
    const mask = document.createElement('div');
    mask.id = maskId;
    mask.className = 'w2-mask' + (opts.extraClass ? ' ' + opts.extraClass : '');
    const sheet = document.createElement('section');
    sheet.id = sheetId;
    sheet.className = 'sheet w2-sheet' + (opts.extraClass ? ' ' + opts.extraClass : '');
    sheet.setAttribute('aria-hidden', 'true');
    sheet.innerHTML = '<div class="sheet-handle"></div><div class="sheet-head"><h3>' + esc(opts.title || '') + '</h3><button type="button" class="icon-btn" id="' + opts.closeId + '" aria-label="关闭">×</button></div><div class="w2-sheet-body" id="' + opts.bodyId + '"></div>';
    shell.appendChild(mask);
    shell.appendChild(sheet);
  }

  function ensureOverlays() {
    if (typeof document === 'undefined') return;
    createOverlay('w2CookMask', 'w2CookSheet', { title: '开始做菜', closeId: 'w2CookClose', bodyId: 'w2CookBody' });
    createOverlay('w2BatchMask', 'w2BatchSheet', { title: '批次详情', closeId: 'w2BatchClose', bodyId: 'w2BatchBody' });
    createOverlay('w2DeleteMask', 'w2DeleteSheet', { title: '删除做饭批次', closeId: 'w2DeleteClose', bodyId: 'w2DeleteBody', extraClass: 'w2-delete-layer' });
  }

  function showOverlay(maskId, sheetId) {
    const mask = $(maskId);
    const sheet = $(sheetId);
    if (mask) mask.classList.add('open');
    if (sheet) {
      sheet.classList.add('open');
      sheet.setAttribute('aria-hidden', 'false');
      sheet.scrollTop = 0;
    }
  }

  function hideOverlay(maskId, sheetId) {
    const mask = $(maskId);
    const sheet = $(sheetId);
    if (mask) mask.classList.remove('open');
    if (sheet) {
      sheet.classList.remove('open');
      sheet.setAttribute('aria-hidden', 'true');
    }
  }

  function releasePendingCover() {
    coverToken += 1;
    if (pendingCover) {
      if (pendingCover.url && HCF.files) HCF.files.revokePhotoUrl(pendingCover.url);
      if (pendingCover.id && HCF.files) {
        HCF.files.removePhoto(pendingCover.id).catch(function () {});
      }
      pendingCover = null;
    }
  }

  function renderPendingCoverPreview() {
    const host = $('w2CookCoverPreview');
    const remove = $('w2CookCoverRemove');
    if (!host) return;
    if (pendingCover && pendingCover.url) {
      host.innerHTML = '<img src="' + esc(pendingCover.url) + '" alt="本批次封面预览"><span>封面已就绪</span>';
      if (remove) remove.hidden = false;
    } else if (pendingCover && pendingCover.processing) {
      host.innerHTML = '<span>封面处理中…</span>';
      if (remove) remove.hidden = true;
    } else {
      host.innerHTML = '<span>未选择封面（可选）</span>';
      if (remove) remove.hidden = true;
    }
  }

  function rowStatusText(row) {
    if (row.status === 'exempt') return '常备，不扣减';
    if (row.status === 'unit_mismatch') return '单位不一致，实扣 0';
    if (row.status === 'missing') return '无库存，实扣 0';
    if (row.status === 'empty') return '库存 0，实扣 0';
    if (row.status === 'shortage') return '现有 ' + fmt(row.stockBefore) + row.unit + '，实扣 ' + fmt(row.actual) + row.unit + '，缺 ' + fmt(row.shortage) + row.unit;
    return '现有 ' + fmt(row.stockBefore) + row.unit + '，实扣 ' + fmt(row.actual) + row.unit;
  }

  function renderCook() {
    const body = $('w2CookBody');
    if (!body) return;
    const today = batches.localDate(new Date());
    const preview = batches.previewBatch(store.get(), activeCookRecipeId, { date: today, now: new Date() });
    if (!preview.ok) {
      HCF.app.toast(preview.error);
      closeCook();
      return;
    }
    const rows = preview.rows.map(function (row) {
      return '<div class="w2-preview-row w2-preview-' + esc(row.status) + '">' +
        '<div class="w2-preview-main"><strong>' + esc(row.name) + '</strong><span>需要 ' + fmt(row.demand) + ' ' + esc(row.unit) + '</span></div>' +
        '<div class="w2-preview-side"><b>' + esc(rowStatusText(row)) + '</b><small>' + esc(row.message) + '</small></div>' +
        '</div>';
    }).join('');
    const shortage = preview.shortages.length
      ? '<div class="w2-shortage-box"><strong>库存不足仍可保存</strong><p>' + esc(preview.shortageMessage) + '</p><small>将按现有数量扣减到 0，不会产生负库存。</small></div>'
      : '<p class="w2-ok-note">原料库存充足（常备不扣减），保存后将按快照扣减。</p>';
    body.innerHTML = '<div class="w2-cook-recipe"><h4>' + esc(preview.recipeName) + '</h4><p>' + esc(kcalText(preview.recipe)) + ' · ' + preview.rows.length + ' 种原料</p></div>' +
      '<div class="w2-preview-list">' + rows + '</div>' +
      shortage +
      '<label class="w2-date-field">做饭日期<input type="date" id="w2CookDate" value="' + esc(preview.date) + '"></label>' +
      '<div class="w2-cover-box"><div class="w2-cover-head"><strong>本批次封面（可选）</strong><small>相机/相册，自动压缩为长边 720px JPEG 并去除 EXIF</small></div>' +
      '<div class="w2-cover-preview" id="w2CookCoverPreview"><span>未选择封面（可选）</span></div>' +
      '<div class="w2-cover-actions"><button type="button" class="ghost-btn" id="w2CookCameraBtn">拍照</button><button type="button" class="ghost-btn" id="w2CookGalleryBtn">从相册选</button><button type="button" class="ghost-btn" id="w2CookCoverRemove" hidden>移除封面</button></div>' +
      '<input type="file" id="w2CookCoverCamera" accept="image/*" capture="environment" hidden>' +
      '<input type="file" id="w2CookCoverGallery" accept="image/*" hidden>' +
      '</div>' +
      '<div class="w2-fixed-actions"><button type="button" class="primary-btn" id="w2CookSaveBtn">保存批次</button><button type="button" class="text-btn" id="w2CookCancel">取消</button></div>';
    const camera = $('w2CookCoverCamera');
    const gallery = $('w2CookCoverGallery');
    const onChange = function (event) {
      const input = event.currentTarget;
      const file = input.files && input.files[0] ? input.files[0] : null;
      input.value = '';
      if (file) handleCookCover(file);
    };
    if (camera) camera.addEventListener('change', onChange);
    if (gallery) gallery.addEventListener('change', onChange);
    renderPendingCoverPreview();
  }

  function openCook(recipeId) {
    ensureOverlays();
    const recipe = store.util.findRecipe(store.get(), recipeId);
    if (!recipe) {
      HCF.app.toast('菜谱不存在');
      return;
    }
    closeDelete();
    closeBatch();
    releasePendingCover();
    activeCookRecipeId = recipeId;
    savingCook = false;
    renderCook();
    if (activeCookRecipeId) showOverlay('w2CookMask', 'w2CookSheet');
  }

  function closeCook() {
    releasePendingCover();
    hideOverlay('w2CookMask', 'w2CookSheet');
    activeCookRecipeId = null;
    savingCook = false;
  }

  async function handleCookCover(file) {
    const token = ++coverToken;
    if (!pendingCover) pendingCover = { id: null, url: null, processing: true };
    else pendingCover = { id: pendingCover.id, url: pendingCover.url, processing: true };
    renderPendingCoverPreview();
    let savedId = null;
    try {
      savedId = await HCF.files.savePhoto(file, { maxEdge: 720, quality: 0.82 });
      if (token !== coverToken) {
        HCF.files.removePhoto(savedId).catch(function () {});
        return;
      }
      const url = await HCF.files.getPhotoUrl(savedId);
      if (token !== coverToken) {
        if (url) HCF.files.revokePhotoUrl(url);
        HCF.files.removePhoto(savedId).catch(function () {});
        return;
      }
      const oldId = pendingCover ? pendingCover.id : null;
      const oldUrl = pendingCover ? pendingCover.url : null;
      if (oldUrl) HCF.files.revokePhotoUrl(oldUrl);
      if (oldId && oldId !== savedId) HCF.files.removePhoto(oldId).catch(function () {});
      pendingCover = { id: savedId, url: url, processing: false };
      renderPendingCoverPreview();
    } catch (_) {
      if (savedId && token === coverToken) HCF.files.removePhoto(savedId).catch(function () {});
      if (token === coverToken) {
        if (pendingCover && pendingCover.processing) {
          pendingCover.processing = false;
          if (!pendingCover.id) pendingCover = null;
        }
        renderPendingCoverPreview();
        HCF.app.toast('封面处理失败，仍可保存批次');
      }
    }
  }

  function removeCookCover() {
    releasePendingCover();
    renderPendingCoverPreview();
  }

  function saveCook() {
    if (savingCook || !activeCookRecipeId) return;
    savingCook = true;
    const button = $('w2CookSaveBtn');
    if (button) {
      button.disabled = true;
      button.textContent = '保存中…';
    }
    const dateInput = $('w2CookDate');
    const chosenDate = dateInput && dateInput.value ? dateInput.value : undefined;
    const photoId = pendingCover && pendingCover.id ? pendingCover.id : null;
    const model = store.get();
    const result = batches.createBatch(model, activeCookRecipeId, {
      date: chosenDate,
      coverPhotoId: photoId,
      now: new Date()
    });
    if (!result.ok) {
      savingCook = false;
      if (button) {
        button.disabled = false;
        button.textContent = '保存批次';
      }
      HCF.app.toast(result.error);
      return;
    }
    if (pendingCover && pendingCover.url) HCF.files.revokePhotoUrl(pendingCover.url);
    pendingCover = null;
    coverToken += 1;
    store.commit();
    closeCook();
    HCF.events.emit('cook:saved', {
      batchId: result.batch.id,
      recipeName: result.batch.recipeName,
      shortages: result.shortages
    });
    HCF.app.toast(result.shortageMessage ? '批次已保存；' + result.shortageMessage : '批次已保存');
    HCF.events.emit('serving:open', { batchId: result.batch.id, date: result.batch.date });
  }

  function batchDeductionText(deduction) {
    const demand = Number.isSafeInteger(deduction.demand) ? deduction.demand : 0;
    const actual = Number.isSafeInteger(deduction.actual) ? deduction.actual : 0;
    if (actual === demand) return '已扣 ' + fmt(actual) + ' ' + deduction.unit;
    if (actual > 0) return '实扣 ' + fmt(actual) + ' ' + deduction.unit + '，缺 ' + fmt(decimal.sub(demand, actual)) + ' ' + deduction.unit;
    const pantry = store.get().pantry.find(function (item) {
      return item.name === deduction.name && item.unit === deduction.unit;
    });
    if (pantry && pantry.staple) return '常备，不扣减';
    if (!pantry && store.get().pantry.some(function (item) { return item.name === deduction.name; })) {
      return '单位不一致，实扣 0';
    }
    return '实扣 0，缺 ' + fmt(demand) + ' ' + deduction.unit;
  }

  function releaseBatchPhoto() {
    batchCoverToken += 1;
    if (batchPhotoUrl && HCF.files) HCF.files.revokePhotoUrl(batchPhotoUrl);
    batchPhotoUrl = null;
  }

  async function loadBatchCover(batch, token) {
    const host = $('w2BatchCoverPreview');
    const remove = $('w2BatchCoverRemove');
    if (!host) return;
    if (!batch.coverPhotoId) {
      host.innerHTML = '<span>暂无封面</span>';
      if (remove) remove.hidden = true;
      return;
    }
    host.innerHTML = '<span>封面加载中…</span>';
    try {
      const url = await HCF.files.getPhotoUrl(batch.coverPhotoId);
      if (token !== batchCoverToken || activeBatchId !== batch.id) {
        if (url) HCF.files.revokePhotoUrl(url);
        return;
      }
      if (!url) {
        host.innerHTML = '<span>封面文件不存在</span>';
        if (remove) remove.hidden = true;
        return;
      }
      batchPhotoUrl = url;
      host.innerHTML = '<img src="' + esc(url) + '" alt="批次 ' + esc(batch.recipeName) + ' 封面"><span>本批次封面</span>';
      if (remove) remove.hidden = false;
    } catch (_) {
      if (token === batchCoverToken) host.innerHTML = '<span>封面加载失败</span>';
    }
  }

  function renderBatch() {
    const body = $('w2BatchBody');
    if (!body || !activeBatchId) return;
    const batch = batches.findBatch(store.get(), activeBatchId);
    if (!batch) {
      closeBatch();
      return;
    }
    releaseBatchPhoto();
    const token = batchCoverToken;
    const rows = (batch.deductions || []).map(function (deduction) {
      const demand = Number.isSafeInteger(deduction.demand) ? deduction.demand : 0;
      const actual = Number.isSafeInteger(deduction.actual) ? deduction.actual : 0;
      const incomplete = actual < demand;
      return '<div class="w2-deduction-row' + (incomplete ? ' is-incomplete' : '') + '">' +
        '<div><strong>' + esc(deduction.name) + '</strong><span>需求 ' + fmt(demand) + ' ' + esc(deduction.unit) + ' · 实扣 ' + fmt(actual) + ' ' + esc(deduction.unit) + '</span></div>' +
        '<b>' + esc(batchDeductionText(deduction)) + '</b></div>';
    }).join('');
    body.innerHTML = '<div class="w2-batch-meta"><h4>' + esc(batch.recipeName) + '</h4><p>' + esc(batch.cookedAt || batch.date) + ' · 热量密度 ' + esc(batch.kcalPer100g === null || batch.kcalPer100g === undefined ? '未填' : fmt(batch.kcalPer100g) + ' 千卡/100克') + '</p></div>' +
      '<label class="w2-date-field">做饭日期<input type="date" id="w2BatchDate" value="' + esc(batch.date) + '"></label>' +
      '<p class="w2-immutable-note">原料、用量和实扣结果保存后不可修改，仅可调整日期和封面。</p>' +
      '<div class="w2-batch-section"><h5>原料与扣减快照</h5>' + (rows || '<p class="w2-empty-line">无原料快照</p>') + '</div>' +
      '<div class="w2-cover-box"><div class="w2-cover-head"><strong>批次封面</strong><small>可替换或删除，旧封面会同步清理</small></div>' +
      '<div class="w2-cover-preview" id="w2BatchCoverPreview"><span>暂无封面</span></div>' +
      '<div class="w2-cover-actions"><button type="button" class="ghost-btn" id="w2BatchCameraBtn">拍照</button><button type="button" class="ghost-btn" id="w2BatchGalleryBtn">从相册选</button><button type="button" class="ghost-btn" id="w2BatchCoverRemove" hidden>删除封面</button></div>' +
      '<input type="file" id="w2BatchCoverCamera" accept="image/*" capture="environment" hidden>' +
      '<input type="file" id="w2BatchCoverGallery" accept="image/*" hidden>' +
      '</div>' +
      '<div class="w2-batch-actions"><button type="button" class="ghost-btn w2-danger-btn" id="w2BatchDeleteBtn">删除批次</button></div>';
    const dateInput = $('w2BatchDate');
    if (dateInput) {
      dateInput.addEventListener('change', function () {
        const result = batches.updateBatchDate(store.get(), activeBatchId, dateInput.value);
        if (!result.ok) {
          dateInput.value = batch.date;
          HCF.app.toast(result.error);
          return;
        }
        store.commit();
        HCF.app.toast('做饭日期已更新');
      });
    }
    const onCoverChange = function (event) {
      const input = event.currentTarget;
      const file = input.files && input.files[0] ? input.files[0] : null;
      input.value = '';
      if (file) handleBatchCover(file);
    };
    if ($('w2BatchCoverCamera')) $('w2BatchCoverCamera').addEventListener('change', onCoverChange);
    if ($('w2BatchCoverGallery')) $('w2BatchCoverGallery').addEventListener('change', onCoverChange);
    loadBatchCover(batch, token);
  }

  function openBatch(batchId) {
    ensureOverlays();
    const batch = batches.findBatch(store.get(), batchId);
    if (!batch) {
      HCF.app.toast('批次不存在');
      return;
    }
    closeCook();
    closeDelete();
    releaseBatchPhoto();
    activeBatchId = batchId;
    renderBatch();
    showOverlay('w2BatchMask', 'w2BatchSheet');
  }

  function closeBatch() {
    releaseBatchPhoto();
    hideOverlay('w2BatchMask', 'w2BatchSheet');
    activeBatchId = null;
  }

  async function handleBatchCover(file) {
    if (!activeBatchId) return;
    const batchId = activeBatchId;
    const token = ++batchCoverToken;
    const host = $('w2BatchCoverPreview');
    if (host) host.innerHTML = '<span>封面处理中…</span>';
    let savedId = null;
    try {
      savedId = await HCF.files.savePhoto(file, { maxEdge: 720, quality: 0.82 });
      if (token !== batchCoverToken || activeBatchId !== batchId) {
        HCF.files.removePhoto(savedId).catch(function () {});
        return;
      }
      const model = store.get();
      const promise = batches.replaceCover(model, batchId, savedId, HCF.files);
      store.commit();
      const result = await promise;
      if (!result.ok) {
        HCF.files.removePhoto(savedId).catch(function () {});
        HCF.app.toast(result.error);
        if (activeBatchId === batchId) renderBatch();
        return;
      }
      if (activeBatchId === batchId) renderBatch();
      HCF.app.toast(result.cleaned === false ? '封面已更新，但旧封面清理失败' : '封面已更新');
    } catch (_) {
      if (savedId && token === batchCoverToken) HCF.files.removePhoto(savedId).catch(function () {});
      if (token === batchCoverToken) {
        HCF.app.toast('封面处理失败，原封面保持不变');
        if (activeBatchId === batchId) renderBatch();
      }
    }
  }

  function removeBatchCover() {
    if (!activeBatchId) return;
    const batch = batches.findBatch(store.get(), activeBatchId);
    if (!batch || !batch.coverPhotoId) return;
    const batchId = activeBatchId;
    const model = store.get();
    const promise = batches.replaceCover(model, batchId, null, HCF.files);
    store.commit();
    promise.then(function (result) {
      if (!result.ok) {
        HCF.app.toast(result.error);
        return;
      }
      if (activeBatchId === batchId) renderBatch();
      HCF.app.toast(result.cleaned === false ? '封面已删除，但本地照片清理失败' : '封面已删除');
    }).catch(function () {
      HCF.app.toast('封面已删除，但本地照片清理失败');
      if (activeBatchId === batchId) renderBatch();
    });
  }

  function renderDelete() {
    const body = $('w2DeleteBody');
    if (!body || !activeDeleteBatchId || !deletePlan || !deletePlan.ok) return;
    const plan = deletePlan;
    const restore = plan.items.length
      ? '<div class="w2-restore-preview"><strong>将按实扣快照回补</strong>' + plan.items.map(function (item) {
        return '<span>' + esc(item.name) + ' +' + fmt(item.actual) + ' ' + esc(item.unit) + '</span>';
      }).join('') + '</div>'
      : '<p class="w2-note">本次批次没有实扣库存，无需回补。</p>';
    const targets = plan.needsTargets.map(function (item, index) {
      const select = item.candidates.length
        ? '<select data-w2-target-select="' + index + '"><option value="">请选择同单位（' + esc(item.unit) + '）目标</option>' +
          item.candidates.map(function (candidate) {
            return '<option value="' + esc(candidate.id) + '">' + esc(candidate.name) + '（' + esc(candidate.unit) + '）</option>';
          }).join('') + '</select>'
        : '<p class="w2-target-empty">没有同单位（' + esc(item.unit) + '）的库存目标，请先在小菜园添加同单位食材。</p>';
      return '<div class="w2-target-field"><label>原库存“' + esc(item.name) + '（' + esc(item.unit) + '）”已改名或删除，请选择同单位目标' + select + '</label></div>';
    }).join('');
    body.innerHTML = '<div class="w2-delete-recipe">确认删除“' + esc(plan.recipeName) + '”的做饭批次？</div>' +
      '<ul class="w2-delete-consequences">' +
      '<li>将回补本次扣减的库存</li>' +
      '<li>将删除做饭批次和封面</li>' +
      '<li>已记录的 ' + plan.servingsCount + ' 条食用记录会保留，今日热量不会减少</li>' +
      '</ul>' +
      restore + targets +
      '<div class="w2-delete-actions"><button type="button" class="ghost-btn" id="w2DeleteCancel">取消</button><button type="button" class="primary-btn w2-delete-confirm-btn" id="w2DeleteConfirm">确认删除并回补</button></div>';
    updateDeleteConfirmState();
  }

  function updateDeleteConfirmState() {
    const sheet = $('w2DeleteSheet');
    const button = $('w2DeleteConfirm');
    if (!sheet || !button || !deletePlan || !deletePlan.ok) return;
    if (!deletePlan.needsTargets.length) {
      button.disabled = false;
      return;
    }
    const selects = Array.from(sheet.querySelectorAll('[data-w2-target-select]'));
    const noCandidates = deletePlan.needsTargets.some(function (item) { return !item.candidates.length; });
    const allSelected = selects.length === deletePlan.needsTargets.length && selects.every(function (select) { return Boolean(select.value); });
    button.disabled = noCandidates || !allSelected;
  }

  function openDeleteConfirm(batchId) {
    ensureOverlays();
    deletePlan = batches.buildDeletePlan(store.get(), batchId);
    if (!deletePlan.ok) {
      HCF.app.toast(deletePlan.error || '批次不存在');
      return;
    }
    activeDeleteBatchId = batchId;
    deleting = false;
    renderDelete();
    showOverlay('w2DeleteMask', 'w2DeleteSheet');
  }

  function closeDelete() {
    hideOverlay('w2DeleteMask', 'w2DeleteSheet');
    activeDeleteBatchId = null;
    deletePlan = null;
    deleting = false;
  }

  async function confirmDelete() {
    if (deleting || !activeDeleteBatchId) return;
    const sheet = $('w2DeleteSheet');
    const button = $('w2DeleteConfirm');
    if (!deletePlan || !deletePlan.ok) return;
    const targets = {};
    if (sheet) {
      sheet.querySelectorAll('[data-w2-target-select]').forEach(function (select) {
        if (!select.value) return;
        const item = deletePlan.needsTargets[Number(select.dataset.w2TargetSelect)];
        if (item) targets[item.key] = select.value;
      });
    }
    const missing = deletePlan.needsTargets.filter(function (item) { return !targets[item.key]; });
    if (missing.length) {
      HCF.app.toast('请为已改名或删除的食材选择同单位目标');
      return;
    }
    deleting = true;
    if (button) {
      button.disabled = true;
      button.textContent = '正在删除…';
    }
    const batchId = activeDeleteBatchId;
    const model = store.get();
    const promise = batches.deleteBatchWithCover(model, batchId, { targets: targets }, HCF.files);
    store.commit();
    let result;
    try {
      result = await promise;
    } catch (_) {
      result = { ok: false, error: '删除失败，请重试' };
    }
    deleting = false;
    if (!result.ok) {
      HCF.app.toast(result.error || '批次不存在或已删除');
      closeDelete();
      return;
    }
    closeDelete();
    closeBatch();
    const photoNote = result.coverPhotoId && result.coverRemoved === false ? '（封面清理失败）' : '';
    HCF.app.toast('批次已删除，库存已回补；' + result.retainedServings + ' 条食用记录已保留' + photoNote);
  }

  function closeAll() {
    closeDelete();
    closeCook();
    closeBatch();
  }

  function handleSheetClick(event) {
    if (event.target.closest('#w2CookClose') || event.target.closest('#w2CookCancel')) {
      closeCook();
      return;
    }
    if (event.target.closest('#w2CookCameraBtn')) {
      if ($('w2CookCoverCamera')) $('w2CookCoverCamera').click();
      return;
    }
    if (event.target.closest('#w2CookGalleryBtn')) {
      if ($('w2CookCoverGallery')) $('w2CookCoverGallery').click();
      return;
    }
    if (event.target.closest('#w2CookCoverRemove')) {
      removeCookCover();
      return;
    }
    if (event.target.closest('#w2CookSaveBtn')) {
      saveCook();
      return;
    }
    if (event.target.closest('#w2BatchClose')) {
      closeBatch();
      return;
    }
    if (event.target.closest('#w2BatchCameraBtn')) {
      if ($('w2BatchCoverCamera')) $('w2BatchCoverCamera').click();
      return;
    }
    if (event.target.closest('#w2BatchGalleryBtn')) {
      if ($('w2BatchCoverGallery')) $('w2BatchCoverGallery').click();
      return;
    }
    if (event.target.closest('#w2BatchCoverRemove')) {
      removeBatchCover();
      return;
    }
    if (event.target.closest('#w2BatchDeleteBtn')) {
      if (activeBatchId) openDeleteConfirm(activeBatchId);
      return;
    }
    if (event.target.closest('#w2DeleteClose') || event.target.closest('#w2DeleteCancel')) {
      closeDelete();
      return;
    }
    if (event.target.closest('#w2DeleteConfirm')) {
      confirmDelete();
    }
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    ensureOverlays();
    $('w2CookMask').addEventListener('click', closeCook);
    $('w2BatchMask').addEventListener('click', closeBatch);
    $('w2DeleteMask').addEventListener('click', closeDelete);
    ['w2CookSheet', 'w2BatchSheet', 'w2DeleteSheet'].forEach(function (id) {
      const sheet = $(id);
      if (sheet) sheet.addEventListener('click', handleSheetClick);
    });
    const deleteBody = $('w2DeleteBody');
    if (deleteBody) deleteBody.addEventListener('change', function (event) {
      if (event.target.closest('[data-w2-target-select]')) updateDeleteConfirmState();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if ($('w2DeleteSheet') && $('w2DeleteSheet').classList.contains('open')) {
        closeDelete();
        return;
      }
      if ($('w2CookSheet') && $('w2CookSheet').classList.contains('open')) {
        closeCook();
        return;
      }
      if ($('w2BatchSheet') && $('w2BatchSheet').classList.contains('open')) closeBatch();
    });
    HCF.events.on('cook:start', function (detail) {
      const recipe = detail && detail.recipeId
        ? store.util.findRecipe(store.get(), detail.recipeId)
        : (detail && detail.recipeName ? store.get().recipes.find(function (item) { return item.name === detail.recipeName; }) : null);
      if (!recipe) {
        HCF.app.toast('菜谱不存在');
        return;
      }
      openCook(recipe.id);
    });
    HCF.events.on('batch:open', function (detail) {
      if (detail && detail.batchId) openBatch(detail.batchId);
    });
    HCF.router.onChange(function () { closeAll(); });
    mounted = true;
  }

  function render() {
    if (typeof document === 'undefined' || !mounted) return;
    if (activeBatchId && !batches.findBatch(store.get(), activeBatchId)) closeBatch();
  }

  HCF.registerModule('views.cook', {
    owner: 'W2',
    mount: mount,
    render: render,
    openCook: openCook,
    closeCook: closeCook,
    openBatch: openBatch,
    closeBatch: closeBatch,
    openDeleteConfirm: openDeleteConfirm,
    closeDelete: closeDelete
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
