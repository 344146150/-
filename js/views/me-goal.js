(function (root) {
  'use strict';
  const HCF = root.HCF = root.HCF || {};
  const store = HCF.store;
  const decimal = HCF.decimal;
  const $ = function (id) { return document.getElementById(id); };

  let mounted = false;

  function esc(value) {
    return store.util.escapeHtml(value);
  }

  function goalApi() {
    return HCF.domain && HCF.domain.goal ? HCF.domain.goal : null;
  }

  function ensureOverlays() {
    if (typeof document === 'undefined') return;
    if ($('w3GoalMask') && $('w3GoalSheet')) return;
    const shell = $('appShell');
    if (!shell) return;
    const mask = document.createElement('div');
    mask.id = 'w3GoalMask';
    mask.className = 'w3-mask w3-goal-mask';
    mask.hidden = true;
    const sheet = document.createElement('section');
    sheet.id = 'w3GoalSheet';
    sheet.className = 'sheet w3-sheet w3-goal-sheet';
    sheet.setAttribute('aria-hidden', 'true');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', '每日目标');
    sheet.innerHTML = '<div class="sheet-handle"></div>' +
      '<div class="sheet-head"><h3>每日目标</h3><button type="button" class="icon-btn" id="w3GoalClose" aria-label="关闭">×</button></div>' +
      '<div class="w3-sheet-body" id="w3GoalBody"></div>';
    shell.appendChild(mask);
    shell.appendChild(sheet);
  }

  function showOverlay() {
    const mask = $('w3GoalMask');
    const sheet = $('w3GoalSheet');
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
    const mask = $('w3GoalMask');
    const sheet = $('w3GoalSheet');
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
    const error = $('w3GoalError');
    if (!error) return;
    error.textContent = message || '';
    error.hidden = !message;
  }

  function syncEnabledField() {
    const toggle = $('w3GoalEnabled');
    const field = $('w3GoalField');
    if (!toggle || !field) return;
    field.hidden = !toggle.checked;
  }

  function open() {
    if (typeof document === 'undefined') return;
    ensureOverlays();
    const api = goalApi();
    const goal = api ? api.getGoal(store.get()) : { enabled: false, kcal: null };
    const body = $('w3GoalBody');
    if (!body) return;
    body.innerHTML =
      '<label class="w3-switch-row">' +
        '<span class="w3-switch-copy"><strong>启用每日目标</strong><small>只作用于今天，历史记录不显示目标差</small></span>' +
        '<input type="checkbox" id="w3GoalEnabled" ' + (goal.enabled ? 'checked' : '') + '>' +
        '<span class="w3-switch-ui" aria-hidden="true"></span>' +
      '</label>' +
      '<label class="w3-field" id="w3GoalField"' + (goal.enabled ? '' : ' hidden') + '>每日目标（千卡）' +
        '<input id="w3GoalKcal" inputmode="numeric" autocomplete="off" placeholder="例如 1800" value="' + (goal.kcal !== null ? esc(decimal.format(goal.kcal)) : '') + '">' +
      '</label>' +
      '<p class="w3-hint">开启时必须填写非负整数千卡（0 合法，不支持小数）。关闭后今日模块不显示剩余或超出。</p>' +
      '<p class="w3-error" id="w3GoalError" hidden></p>' +
      '<div class="w3-fixed-actions">' +
        '<button type="button" class="primary-btn" id="w3GoalSave">保存目标</button>' +
        '<button type="button" class="text-btn" id="w3GoalCancel">取消</button>' +
      '</div>';
    syncEnabledField();
    showOverlay();
  }

  function close() {
    hideOverlay();
  }

  function save() {
    const api = goalApi();
    const toggle = $('w3GoalEnabled');
    const input = $('w3GoalKcal');
    if (!api || !toggle || !input) return false;
    const enabled = Boolean(toggle.checked);
    const kcalText = input.value;
    const result = api.setGoal(store.get(), { enabled: enabled, kcalText: kcalText });
    if (!result.ok) {
      showError(result.error);
      return false;
    }
    store.commit();
    close();
    HCF.app.toast(enabled ? '每日目标已保存' : '每日目标已关闭');
    return true;
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = (context && context.model) || store.get();
    const api = goalApi();
    const goal = api ? api.getGoal(model) : { enabled: false, kcal: null };
    const summary = goal.enabled && goal.kcal !== null
      ? '目标 ' + decimal.format(goal.kcal) + ' 千卡'
      : '未开启';
    return '<section class="w3-me-goal-card">' +
      '<div class="w3-me-goal-main">' +
        '<span class="w3-kicker">每日目标</span>' +
        '<strong id="w3GoalSummary">' + esc(summary) + '</strong>' +
        '<small>只作用于今天，可在首页今日状态查看剩余</small>' +
      '</div>' +
      '<button type="button" class="w3-pill-btn" data-w3-goal-open>设置目标</button>' +
    '</section>';
  }

  function handleMeClick(event) {
    if (!event.target.closest('[data-w3-goal-open]')) return;
    HCF.events.emit('goal:open', {});
  }

  function handleSheetClick(event) {
    if (event.target.closest('#w3GoalClose') || event.target.closest('#w3GoalCancel')) {
      close();
      return;
    }
    if (event.target.closest('#w3GoalSave')) save();
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    ensureOverlays();
    const view = $('view-me');
    if (view) view.addEventListener('click', handleMeClick);
    const mask = $('w3GoalMask');
    if (mask) mask.addEventListener('click', close);
    const sheet = $('w3GoalSheet');
    if (sheet) {
      sheet.addEventListener('click', handleSheetClick);
      sheet.addEventListener('change', function (event) {
        if (event.target && event.target.id === 'w3GoalEnabled') {
          syncEnabledField();
          showError('');
        }
      });
      sheet.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && event.target && event.target.id === 'w3GoalKcal') {
          event.preventDefault();
          save();
        }
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      const goalSheet = $('w3GoalSheet');
      if (goalSheet && goalSheet.classList.contains('open')) close();
    });
    HCF.events.on('goal:open', function () { open(); });
    mounted = true;
  }

  function render() {}

  if (HCF.slots) {
    HCF.slots.register('me.goal', renderSlot, { owner: 'W3', priority: 0 });
  }

  HCF.registerModule('views.meGoal', {
    owner: 'W3',
    ready: true,
    mount: mount,
    render: render,
    renderSlot: renderSlot,
    open: open,
    close: close,
    save: save
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
