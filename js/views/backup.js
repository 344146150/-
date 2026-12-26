(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;
  let pageOpen = false;
  let busy = false;
  let statusMessage = '';
  let statusKind = 'info';
  let pendingImport = null;
  let pendingFileName = '';
  let modalError = '';

  function backupApi() {
    return HCF.domain && HCF.domain.backup ? HCF.domain.backup : null;
  }

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function privacyNotice() {
    const api = backupApi();
    return api && api.PRIVACY_NOTICE ? api.PRIVACY_NOTICE : '备份含饮食记录与照片，请勿公开分享';
  }

  function currentCounts(model) {
    const api = backupApi();
    const source = model || store.get();
    if (!api) return { recipes: 0, pantry: 0, batches: 0, servings: 0, meals: 0, shopping: 0, photos: 0 };
    return api.counts(source, api.referencedPhotoIds(source).length);
  }

  function countsLine(stats) {
    return '菜谱 ' + stats.recipes + ' 道、小菜园 ' + stats.pantry + ' 种、做饭批次 ' + stats.batches +
      ' 次、热量记录 ' + stats.meals + ' 条、购物清单 ' + stats.shopping + ' 项、封面照片 ' + stats.photos + ' 张';
  }

  function formatExportedAt(value) {
    if (!value) return '未知时间';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.getFullYear() + '-' + String(parsed.getMonth() + 1).padStart(2, '0') + '-' +
      String(parsed.getDate()).padStart(2, '0') + ' ' + String(parsed.getHours()).padStart(2, '0') + ':' +
      String(parsed.getMinutes()).padStart(2, '0');
  }

  function ensureOverlays() {
    if (typeof document === 'undefined') return;
    const shell = $('appShell');
    if (!shell) return;
    if (!$('w5BackupPage')) {
      const page = document.createElement('section');
      page.id = 'w5BackupPage';
      page.className = 'w5-page';
      page.setAttribute('aria-hidden', 'true');
      page.setAttribute('role', 'dialog');
      page.setAttribute('aria-label', '数据备份');
      page.innerHTML =
        '<div class="w5-page-head">' +
          '<button type="button" class="icon-btn" id="w5BackBtn" aria-label="返回我的">←</button>' +
          '<div class="w5-page-title"><h2>数据备份</h2><p>本地 ZIP 备份与恢复，不加密，不上传</p></div>' +
        '</div>' +
        '<div class="w5-page-body" id="w5BackupBody"></div>';
      shell.appendChild(page);
    }
    if (!$('w5ModalMask')) {
      const mask = document.createElement('div');
      mask.id = 'w5ModalMask';
      mask.className = 'w5-modal-mask';
      mask.hidden = true;
      shell.appendChild(mask);
    }
    if (!$('w5Modal')) {
      const modal = document.createElement('section');
      modal.id = 'w5Modal';
      modal.className = 'w5-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('aria-label', '确认导入备份');
      modal.innerHTML = '<div id="w5ModalBody"></div>';
      shell.appendChild(modal);
    }
  }

  function renderPage() {
    if (typeof document === 'undefined' || !pageOpen) return;
    const body = $('w5BackupBody');
    const api = backupApi();
    if (!body || !api) return;
    const model = store.get();
    const stats = currentCounts(model);
    const notice = esc(privacyNotice());
    const statCards = [
      ['菜谱', stats.recipes, '道'],
      ['小菜园', stats.pantry, '种'],
      ['做饭批次', stats.batches, '次'],
      ['热量记录', stats.meals, '条'],
      ['购物清单', stats.shopping, '项'],
      ['封面照片', stats.photos, '张']
    ].map(function (row) {
      return '<div class="w5-stat"><span>' + esc(row[0]) + '</span><strong>' + row[1] + '</strong><small>' + row[2] + '</small></div>';
    }).join('');

    const statusClass = statusKind === 'ok' ? ' is-ok' : (statusKind === 'error' ? ' is-error' : '');
    body.innerHTML =
      '<div class="w5-notice"><strong>隐私提示</strong><span>' + notice + '</span></div>' +
      '<div class="w5-stats" id="w5Stats">' + statCards + '</div>' +
      '<section class="w5-card">' +
        '<div class="w5-card-head"><h3>导出备份</h3><span class="w5-tag">.zip · 不加密</span></div>' +
        '<p>导出 manifest.json、data.json 与 photos/ 批次封面；导出前后都会显示条目数量与隐私提示。</p>' +
        '<p class="w5-hint" id="w5ExportSummary">导出前当前数据：' + esc(countsLine(stats)) + '。' + notice + '</p>' +
        '<button type="button" class="w5-primary-btn" id="w5ExportBtn"' + (busy ? ' disabled' : '') + '>' +
          (busy && statusMessage.indexOf('导出') >= 0 ? '正在导出…' : '导出 ZIP 备份') +
        '</button>' +
      '</section>' +
      '<section class="w5-card">' +
        '<div class="w5-card-head"><h3>导入备份</h3><span class="w5-tag">整库替换</span></div>' +
        '<p>选择本应用导出的 ZIP，先校验结构、版本、数值与照片完整性，再展示将替换的数据统计并二次确认。整库事务替换，失败时原数据不变。</p>' +
        '<button type="button" class="w5-secondary-btn" id="w5ImportBtn"' + (busy ? ' disabled' : '') + '>选择 ZIP 并预览</button>' +
      '</section>' +
      '<div class="w5-status' + statusClass + '" id="w5Status" role="status" aria-live="polite"' + (statusMessage ? '' : ' hidden') + '>' + esc(statusMessage) + '</div>' +
      '<p class="w5-footnote">仅支持版本 1 或 2 的 .zip 备份，旧版 JSON 备份不再支持。照片保存在本机私有存储（浏览器为 IndexedDB）；替换/删除封面或导入备份时会清理旧照片。</p>';
  }

  function renderModal() {
    if (typeof document === 'undefined' || !pendingImport) return;
    const body = $('w5ModalBody');
    if (!body) return;
    const api = backupApi();
    const current = currentCounts(store.get());
    const incoming = pendingImport.stats || { recipes: 0, pantry: 0, batches: 0, servings: 0, meals: 0, shopping: 0, photos: 0 };
    const rows = [
      ['菜谱', current.recipes, incoming.recipes, '道'],
      ['小菜园', current.pantry, incoming.pantry, '种'],
      ['做饭批次', current.batches, incoming.batches, '次'],
      ['热量记录', current.meals, incoming.meals, '条'],
      ['购物清单', current.shopping, incoming.shopping, '项'],
      ['封面照片', current.photos, incoming.photos, '张']
    ].map(function (row) {
      const changed = row[1] !== row[2];
      return '<div class="w5-replace-row' + (changed ? ' is-changed' : '') + '">' +
        '<span>' + esc(row[0]) + '</span>' +
        '<strong>当前 ' + row[1] + ' ' + row[3] + ' → 导入后 ' + row[2] + ' ' + row[3] + '</strong>' +
      '</div>';
    }).join('');
    const exportedAt = formatExportedAt(pendingImport.manifest && pendingImport.manifest.exportedAt);
    body.innerHTML =
      '<div class="w5-modal-head"><h3>确认导入备份</h3></div>' +
      '<p class="w5-modal-file">文件：' + esc(pendingFileName || 'backup.zip') + ' · 导出于 ' + esc(exportedAt) + '</p>' +
      '<div class="w5-modal-save" id="w5ModalStatsLabel">将替换当前全部数据与照片（' + esc(api ? api.PRIVACY_NOTICE : privacyNotice()) + '）：</div>' +
      '<div class="w5-replace-table" id="w5ReplaceTable">' + rows + '</div>' +
      '<p class="w5-modal-warn">确认后将整库替换当前数据与照片，并清理旧照片；若校验或写入失败，原数据保持不变。</p>' +
      (modalError ? '<p class="w5-error" id="w5ModalError">' + esc(modalError) + '</p>' : '') +
      '<div class="w5-modal-actions">' +
        '<button type="button" class="w5-secondary-btn" id="w5ImportCancelBtn"' + (busy ? ' disabled' : '') + '>取消</button>' +
        '<button type="button" class="w5-primary-btn" id="w5ImportConfirmBtn"' + (busy ? ' disabled' : '') + '>' + (busy ? '正在导入…' : '确认替换并导入') + '</button>' +
      '</div>';
  }

  function openModal() {
    ensureOverlays();
    renderModal();
    const mask = $('w5ModalMask');
    const modal = $('w5Modal');
    if (mask) {
      mask.hidden = false;
      mask.classList.add('open');
    }
    if (modal) {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
    }
    const confirmButton = $('w5ImportConfirmBtn');
    if (confirmButton) confirmButton.focus();
  }

  function closeModal() {
    pendingImport = null;
    pendingFileName = '';
    modalError = '';
    const mask = $('w5ModalMask');
    const modal = $('w5Modal');
    if (mask) {
      mask.classList.remove('open');
      mask.hidden = true;
    }
    if (modal) {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
    }
  }

  function openPage() {
    if (typeof document === 'undefined') return;
    ensureOverlays();
    if (HCF.app && typeof HCF.app.closeSheets === 'function') HCF.app.closeSheets();
    pageOpen = true;
    statusMessage = '';
    statusKind = 'info';
    renderPage();
    const page = $('w5BackupPage');
    if (page) {
      page.classList.add('open');
      page.setAttribute('aria-hidden', 'false');
    }
    const body = $('w5BackupBody');
    if (body) body.scrollTop = 0;
    const api = backupApi();
    if (api && typeof api.ensureZip === 'function') api.ensureZip().catch(function () {});
  }

  function closePage() {
    if (pendingImport) closeModal();
    const page = $('w5BackupPage');
    if (page) {
      page.classList.remove('open');
      page.setAttribute('aria-hidden', 'true');
    }
    pageOpen = false;
  }

  async function startExport() {
    if (busy) return;
    const api = backupApi();
    if (!api) {
      statusKind = 'error';
      statusMessage = '备份模块不可用';
      renderPage();
      return;
    }
    busy = true;
    statusKind = 'info';
    statusMessage = '正在生成备份 ZIP…';
    renderPage();
    try {
      await api.ensureZip();
      const result = await api.exportBackup(store.get(), HCF.files);
      if (!result.ok) {
        statusKind = 'error';
        statusMessage = result.error || '导出失败';
        HCF.app.toast('导出失败：' + statusMessage);
      } else {
        statusKind = 'ok';
        statusMessage = '已导出 ' + result.filename + '：' + countsLine(result.stats) + '。' + api.PRIVACY_NOTICE;
        HCF.app.toast('备份 ZIP 已导出');
      }
    } catch (error) {
      statusKind = 'error';
      statusMessage = '导出失败：' + (error && error.message ? error.message : String(error));
      HCF.app.toast(statusMessage);
    }
    busy = false;
    renderPage();
  }

  async function readFileBytes(file) {
    if (file && typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
    if (file && file.bytes) return new Uint8Array(file.bytes);
    throw new Error('文件内容无法读取');
  }

  async function startImport() {
    if (busy) return;
    const api = backupApi();
    if (!api) {
      statusKind = 'error';
      statusMessage = '备份模块不可用';
      renderPage();
      return;
    }
    busy = true;
    statusKind = 'info';
    statusMessage = '请选择备份 ZIP 文件…';
    renderPage();
    let file = null;
    try {
      file = await HCF.files.importFile({ accept: '.zip,application/zip' });
      if (file) await api.ensureZip();
    } catch (error) {
      busy = false;
      statusKind = 'error';
      statusMessage = '选择文件失败：' + (error && error.message ? error.message : String(error));
      HCF.app.toast(statusMessage);
      renderPage();
      return;
    }
    if (!file) {
      busy = false;
      statusKind = 'info';
      statusMessage = '';
      renderPage();
      return;
    }
    let bytes;
    try {
      bytes = await readFileBytes(file);
    } catch (error) {
      busy = false;
      statusKind = 'error';
      statusMessage = '无法读取备份文件：' + (error && error.message ? error.message : String(error));
      HCF.app.toast(statusMessage);
      renderPage();
      return;
    }
    const prepared = api.parseBackup(bytes);
    busy = false;
    if (!prepared.ok) {
      statusKind = 'error';
      statusMessage = prepared.error || '备份校验失败';
      HCF.app.toast('导入失败：' + statusMessage);
      renderPage();
      return;
    }
    statusKind = 'info';
    statusMessage = '文件校验通过，请确认是否替换当前全部数据。';
    pendingImport = prepared;
    pendingFileName = file.name || 'backup.zip';
    modalError = '';
    renderPage();
    openModal();
  }

  async function confirmImport() {
    if (busy || !pendingImport) return;
    const api = backupApi();
    if (!api) return;
    busy = true;
    modalError = '';
    renderModal();
    let result;
    try {
      result = await api.applyImport(pendingImport, { store: store, files: HCF.files });
    } catch (error) {
      result = { ok: false, error: error && error.message ? error.message : String(error) };
    }
    busy = false;
    if (!result.ok) {
      modalError = result.error || '导入失败';
      statusKind = 'error';
      statusMessage = modalError;
      renderModal();
      renderPage();
      HCF.app.toast('导入失败，原数据保持不变');
      return;
    }
    const stats = result.stats || pendingImport.stats;
    statusKind = 'ok';
    statusMessage = '导入完成：' + countsLine(stats) + '已恢复。';
    closeModal();
    HCF.app.toast('备份已导入，当前数据已替换');
    renderPage();
  }

  function handleMeClick(event) {
    if (event.target.closest('[data-w5-open-backup]')) openPage();
  }

  function handlePageClick(event) {
    if (event.target.closest('#w5BackBtn')) {
      closePage();
      return;
    }
    if (event.target.closest('#w5ExportBtn')) {
      startExport();
      return;
    }
    if (event.target.closest('#w5ImportBtn')) startImport();
  }

  function handleModalClick(event) {
    if (event.target.closest('#w5ImportCancelBtn')) {
      if (!busy) closeModal();
      return;
    }
    if (event.target.closest('#w5ImportConfirmBtn')) confirmImport();
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = (context && context.model) || store.get();
    const stats = currentCounts(model);
    return '<section class="w5-me-card">' +
      '<div class="w5-me-main">' +
        '<span class="w5-kicker">数据备份</span>' +
        '<strong>菜谱 ' + stats.recipes + ' 道 · 热量记录 ' + stats.meals + ' 条 · 购物清单 ' + stats.shopping + ' 项</strong>' +
        '<small>' + esc(privacyNotice()) + '</small>' +
      '</div>' +
      '<div class="w5-me-actions">' +
        '<button type="button" class="w5-pill-btn is-primary" data-w5-open-backup>管理备份</button>' +
      '</div>' +
    '</section>';
  }

  function render() {
    if (typeof document === 'undefined') return;
    if (pageOpen) renderPage();
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    ensureOverlays();
    const meView = $('accountBody') || $('view-me');
    if (meView) meView.addEventListener('click', handleMeClick);
    const page = $('w5BackupPage');
    if (page) page.addEventListener('click', handlePageClick);
    const modal = $('w5Modal');
    if (modal) modal.addEventListener('click', handleModalClick);
    const mask = $('w5ModalMask');
    if (mask) mask.addEventListener('click', function () { if (!busy) closeModal(); });
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (pendingImport) {
        if (!busy) closeModal();
        return;
      }
      if (pageOpen) closePage();
    });
    if (HCF.events && typeof HCF.events.on === 'function') {
      HCF.events.on('backup:export', function () {
        ensureOverlays();
        if (!pageOpen) openPage();
        startExport();
      });
      HCF.events.on('backup:import', function () {
        ensureOverlays();
        if (!pageOpen) openPage();
        startImport();
      });
    }
    const api = backupApi();
    if (api && typeof api.ensureZip === 'function') api.ensureZip().catch(function () {});
    mounted = true;
  }

  if (HCF.slots) {
    HCF.slots.register('me.backup', renderSlot, { owner: 'W5', priority: 0 });
  }

  HCF.registerModule('views.backup', {
    owner: 'W5',
    ready: true,
    mount: mount,
    render: render,
    renderSlot: renderSlot,
    openPage: openPage,
    closePage: closePage,
    startExport: startExport,
    startImport: startImport,
    confirmImport: confirmImport,
    isOpen: function () { return pageOpen; }
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
