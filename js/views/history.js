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

  function sourceLabel(serving) {
    const domain = HCF.domain && HCF.domain.servings;
    if (domain && typeof domain.sourceLabel === 'function') return domain.sourceLabel(serving);
    if (serving.source === 'weight') return '重量换算';
    if (serving.source === 'manual') return '手动总热量';
    return '未填';
  }

  function servingDetail(serving) {
    const unfilled = serving.kcal === null || serving.kcal === undefined || serving.source === 'unfilled';
    if (unfilled) return Number.isSafeInteger(serving.weight) ? '重量 ' + decimal.format(serving.weight) + ' 克 · 未填' : '未填';
    if (serving.source === 'weight') {
      if (Number.isSafeInteger(serving.weight)) {
        return '重量 ' + decimal.format(serving.weight) + ' 克 · ' + decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
      }
      return decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
    }
    return '总热量 ' + decimal.format(serving.kcal) + ' 千卡 · ' + sourceLabel(serving);
  }

  function renderSlot(host, context) {
    if (typeof document === 'undefined') return '';
    const model = (context && context.model) || store.get();
    const domain = HCF.domain && HCF.domain.servings;
    const groups = domain ? domain.history(model) : [];
    const total = groups.reduce(function (count, group) { return count + group.servings.length; }, 0);
    const head = '<div class="w3-history-head">' +
      '<div><span class="w3-kicker">全部历史</span><h2>食用记录</h2></div>' +
      '<span class="w3-history-count">' + total + ' 条</span>' +
    '</div>';
    if (!groups.length) {
      return '<section class="w3-history-card">' + head + '<p class="w3-empty-line">还没有食用记录，做完饭记得记一笔。</p></section>';
    }
    const body = groups.map(function (group) {
      const rows = group.servings.map(function (serving) {
        return '<div class="w3-history-row" data-w3-history-serving="' + esc(serving.id) + '">' +
          '<div class="w3-row-main">' +
            '<strong>' + esc(serving.recipeName) + '</strong>' +
            '<span>' + esc(servingDetail(serving)) + '</span>' +
          '</div>' +
          '<button type="button" class="w3-mini-btn is-danger" data-w3-history-delete="' + esc(serving.id) + '" aria-label="删除 ' + esc(serving.recipeName) + ' 的食用记录">删除</button>' +
        '</div>';
      }).join('');
      const summary = '已知 ' + decimal.format(group.knownKcal) + ' 千卡' + (group.unfilledCount ? ' · ' + group.unfilledCount + ' 条未填' : '');
      return '<section class="w3-history-day" data-w3-history-date="' + esc(group.date) + '">' +
        '<div class="w3-history-day-head"><strong>' + esc(group.date) + '</strong><span>' + esc(summary) + '</span></div>' +
        rows +
      '</section>';
    }).join('');
    return '<section class="w3-history-card">' + head + body + '</section>';
  }

  function handleClick(event) {
    const button = event.target.closest('[data-w3-history-delete]');
    if (!button) return;
    HCF.events.emit('serving:delete', { servingId: button.dataset.w3HistoryDelete });
  }

  function mount() {
    if (mounted || typeof document === 'undefined') return;
    const view = $('view-me');
    if (view) view.addEventListener('click', handleClick);
    mounted = true;
  }

  function render() {}

  if (HCF.slots) {
    HCF.slots.register('me.history', renderSlot, { owner: 'W3', priority: 0 });
  }

  HCF.registerModule('views.history', {
    owner: 'W3',
    ready: true,
    mount: mount,
    render: render,
    renderSlot: renderSlot
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
